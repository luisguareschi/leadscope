/**
 * Run read-only smoke evaluation suites against LeadScope's real prompt and turn engine:
 *   npm run eval:smoke -- --snapshot /path/to/snapshot.json --suite ../.agents/skills/smoke-eval/suites/altamira-uruguay.json
 *   npm run eval:smoke -- --company altamira-uruguay --models claude-sonnet-5-5,claude-haiku-5-5 --out /tmp/eval.json --html /tmp/eval.html
 *
 * Reads company config, instructions, and knowledge in read-only mode (either from an exported
 * JSON snapshot or directly from Postgres via DATABASE_URL). Writes nothing to Postgres, WhatsApp,
 * or HubSpot.
 */
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { parseCompanyConfig } from "../src/companies/company-config.js";
import type { LoadedCompany } from "../src/companies/load-company.js";
import { loadEnv } from "../src/config/env.js";
import { rulesFor } from "../src/conversation/turn-rules.js";
import { createPrisma } from "../src/lib/prisma.js";
import { buildChatTurns } from "../src/engine/history.js";
import {
  knowledgeDocuments,
  sendableKnowledgeFiles,
  type FileNode,
  type FolderNode,
} from "../src/engine/knowledge-tree.js";
import {
  buildSystemPrompt,
  buildTurnContext,
  type PromptThread,
} from "../src/engine/prompt.js";
import { decideTurn } from "../src/engine/turn.js";
import type { Collected, LeadStage, ThreadState } from "../src/engine/types.js";
import { anthropicUsd } from "../src/features/metrics/pricing.js";
import { createAnthropicClient } from "../src/llm/anthropic.js";
import type { EffortLevel } from "../src/llm/types.js";
import {
  buildPlatformScenarios,
  evaluateTurn,
  normalizeSuite,
  renderHtmlReport,
  smokeSuiteSchema,
  type ModelRunResult,
  type NormalizedScenario,
  type ScenarioResult,
  type SmokeReport,
  type TurnResult,
} from "./smoke-eval-lib.js";

const snapshotFileSchema = z.object({
  id: z.string(),
  folderId: z.string().nullable().default(null),
  name: z.string(),
  format: z.string().optional(),
  visibility: z.enum(["internal", "public"]).default("internal"),
  includeInPrompt: z.boolean().default(true),
  storagePath: z.string().nullable().default(null),
  description: z.string().nullable().default(null),
  text: z.string().default(""),
  updatedAt: z.union([z.string(), z.date()]),
});

const snapshotSchema = z.object({
  company: z.object({
    id: z.string(),
    slug: z.string().optional(),
    name: z.string(),
    instructions: z.string().default(""),
    config: z.unknown(),
  }),
  folders: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        parentId: z.string().nullable().default(null),
      }),
    )
    .default([]),
  files: z.array(snapshotFileSchema).default([]),
});

type LoadedSnapshot = {
  company: {
    id: string;
    slug: string;
    name: string;
    instructions: string;
    config: unknown;
  };
  folders: FolderNode[];
  files: FileNode[];
};

function parseDate(value: string | Date): Date {
  if (value instanceof Date) return value;
  const normalized = value.includes("T")
    ? value
    : `${value.replace(" ", "T")}Z`;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

async function loadFromSnapshotFile(filePath: string): Promise<LoadedSnapshot> {
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
  const parsed = snapshotSchema.parse(raw);
  return {
    company: {
      id: parsed.company.id,
      slug: parsed.company.slug ?? parsed.company.name.toLowerCase(),
      name: parsed.company.name,
      instructions: parsed.company.instructions,
      config: parsed.company.config,
    },
    folders: parsed.folders,
    files: parsed.files.map((file) => ({
      id: file.id,
      folderId: file.folderId,
      name: file.name,
      format: file.format,
      visibility: file.visibility,
      includeInPrompt: file.includeInPrompt,
      storagePath: file.storagePath,
      description: file.description,
      text: file.text,
      updatedAt: parseDate(file.updatedAt),
    })),
  };
}

async function loadFromDatabase(slug: string): Promise<LoadedSnapshot> {
  const env = loadEnv();
  const db = createPrisma(env.DATABASE_URL);
  try {
    const company = await db.company.findUnique({
      where: { slug },
      select: {
        id: true,
        slug: true,
        name: true,
        instructions: true,
        config: true,
      },
    });
    if (!company) {
      throw new Error(`Company "${slug}" not found in DATABASE_URL`);
    }
    const [folders, files] = await Promise.all([
      db.knowledgeFolder.findMany({
        where: { companyId: company.id },
        select: { id: true, parentId: true, name: true },
      }),
      db.knowledgeFile.findMany({
        where: { companyId: company.id },
        select: {
          id: true,
          folderId: true,
          name: true,
          format: true,
          visibility: true,
          includeInPrompt: true,
          storagePath: true,
          description: true,
          text: true,
          updatedAt: true,
        },
      }),
    ]);
    return {
      company,
      folders,
      files: files.map((file) => ({
        ...file,
        visibility: file.visibility === "public" ? "public" : "internal",
      })),
    };
  } finally {
    await db.$disconnect();
  }
}

const VALID_EFFORTS = new Set<EffortLevel>([
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);

async function main() {
  const { values } = parseArgs({
    options: {
      snapshot: { type: "string" },
      company: { type: "string" },
      suite: { type: "string" },
      models: { type: "string" },
      effort: { type: "string" },
      "tool-choice": { type: "string" },
      runs: { type: "string" },
      instructions: { type: "string" },
      only: { type: "string" },
      out: { type: "string" },
      html: { type: "string" },
      "no-platform": { type: "boolean", default: false },
      "no-fail-exit": { type: "boolean", default: false },
    },
  });

  let effortOverride: EffortLevel | undefined;
  if (values.effort) {
    const normalized = values.effort.trim().toLowerCase() as EffortLevel;
    if (!VALID_EFFORTS.has(normalized)) {
      console.error(
        `Invalid --effort "${values.effort}". Use one of: low, medium, high, xhigh, max.`,
      );
      process.exit(1);
    }
    effortOverride = normalized;
  }

  let toolChoiceOverride: "auto" | "tool" | undefined;
  if (values["tool-choice"]) {
    const normalized = values["tool-choice"].trim().toLowerCase();
    if (normalized !== "auto" && normalized !== "tool") {
      console.error(
        `Invalid --tool-choice "${values["tool-choice"]}". Use auto or tool.`,
      );
      process.exit(1);
    }
    toolChoiceOverride = normalized;
  }

  const runs = values.runs ? Number.parseInt(values.runs, 10) : 1;
  if (!Number.isInteger(runs) || runs < 1 || runs > 10) {
    console.error(
      `Invalid --runs "${values.runs}". Use an integer from 1 to 10.`,
    );
    process.exit(1);
  }

  if (!values.snapshot && !values.company) {
    console.error(
      "Pass --snapshot <path.json> or --company <slug> (with DATABASE_URL).",
    );
    process.exit(1);
  }

  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) {
    console.error("Missing ANTHROPIC_API_KEY environment variable.");
    process.exit(1);
  }

  const snapshot = values.snapshot
    ? await loadFromSnapshotFile(values.snapshot)
    : await loadFromDatabase(values.company!);

  const instructions = values.instructions
    ? fs.readFileSync(values.instructions, "utf8")
    : snapshot.company.instructions;

  const baseConfig = parseCompanyConfig(snapshot.company.config);
  const documents = knowledgeDocuments(snapshot.folders, snapshot.files);
  const sendableFiles = sendableKnowledgeFiles(
    snapshot.folders,
    snapshot.files,
  );
  const sendableById = new Map(sendableFiles.map((file) => [file.id, file]));
  const internalFileNames = snapshot.files
    .filter((file) => file.visibility !== "public")
    .map((file) => file.name);

  let scenarios: NormalizedScenario[] = [];
  let defaultExpect;
  if (values.suite) {
    const rawSuite = JSON.parse(
      fs.readFileSync(values.suite, "utf8"),
    ) as unknown;
    const suite = smokeSuiteSchema.parse(rawSuite);
    defaultExpect = suite.defaultExpect;
    scenarios.push(...normalizeSuite(suite));
  }
  if (!values["no-platform"]) {
    scenarios.push(
      ...buildPlatformScenarios(
        baseConfig,
        sendableFiles,
        internalFileNames,
        defaultExpect,
      ),
    );
  }
  if (values.only) {
    const filter = new Set(
      values.only
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean),
    );
    scenarios = scenarios.filter((scenario) => filter.has(scenario.id));
  }
  if (scenarios.length === 0) {
    console.error(
      "No scenarios selected. Pass --suite <path.json> or omit --no-platform.",
    );
    process.exit(1);
  }

  const models = (values.models || baseConfig.llm.model)
    .split(",")
    .map((model) => model.trim())
    .filter(Boolean);

  const system = buildSystemPrompt({
    config: baseConfig,
    companyName: snapshot.company.name,
    instructions,
    documents,
    sendableFiles,
  });

  console.error(
    `Smoke eval: ${snapshot.company.name} | scenarios=${scenarios.length}${runs > 1 ? ` x${runs} runs` : ""} | models=${models.join(", ")}${effortOverride ? ` | effort=${effortOverride}` : ""}${toolChoiceOverride ? ` | tool_choice=${toolChoiceOverride}` : ""} | system=${system.length} chars | docs=${documents.length} | sendable=${sendableFiles.length}`,
  );

  const llm = createAnthropicClient(apiKey);
  const report: SmokeReport = {
    generatedAt: new Date().toISOString(),
    company: {
      id: snapshot.company.id,
      slug: snapshot.company.slug,
      name: snapshot.company.name,
      configuredModel: baseConfig.llm.model,
    },
    systemChars: system.length,
    documentsCount: documents.length,
    sendableFiles: sendableFiles.map((file) => file.path),
    models: {},
  };

  let anyFailure = false;

  for (const model of models) {
    console.error(`\n=== ${model} ===`);
    const config = {
      ...baseConfig,
      llm: { ...baseConfig.llm, model },
    };
    const fakeCompany = {
      id: snapshot.company.id,
      slug: snapshot.company.slug,
      name: snapshot.company.name,
      config,
      instructions,
    } as LoadedCompany;
    const rules = rulesFor(fakeCompany);

    const scenarioResults: ScenarioResult[] = [];
    let totalInput = 0;
    let totalOutput = 0;
    let totalThinking = 0;
    let totalCacheRead = 0;
    let totalCacheWrite = 0;
    let totalLatency = 0;
    let totalCalls = 0;
    let totalUsd = 0;

    try {
      for (let run = 1; run <= runs; run += 1) {
        for (const scenario of scenarios) {
          const scenarioId = runs > 1 ? `${scenario.id}#r${run}` : scenario.id;
          let thread: PromptThread = {
            state: "greeting" as ThreadState,
            stage: "qualifying" as LeadStage,
            collected: {} as Collected,
            callTime: null,
            summary: null,
            stageChangedByEmail: null,
            name: scenario.leadName,
            source: scenario.source,
          };
          const history: Array<{ role: "lead" | "assistant"; body: string }> =
            [];
          const turnResults: TurnResult[] = [];

          for (let i = 0; i < scenario.turns.length; i += 1) {
            const currentTurn = scenario.turns[i]!;
            history.push({ role: "lead", body: currentTurn.lead });

            const turnContext = buildTurnContext(
              thread,
              config,
              snapshot.company.name,
              new Date(),
            );
            const chatTurns = buildChatTurns(
              history.map((message) => ({
                direction: message.role === "lead" ? "inbound" : "outbound",
                type: "text",
                body: message.body,
                sentByEmail: null,
              })),
              config.llm.historyLimit,
              thread.source,
            );

            const res = await llm.complete({
              model,
              temperature: config.llm.temperature,
              timeoutMs: config.llm.timeoutMs,
              ...(effortOverride ? { effort: effortOverride } : {}),
              ...(toolChoiceOverride ? { toolChoice: toolChoiceOverride } : {}),
              system,
              turnContext,
              messages: chatTurns,
              scenario: {
                config,
                companyName: snapshot.company.name,
                thread,
                documents,
                sendableFiles,
              },
            });

            const decision = decideTurn(
              thread,
              { kind: "model", output: res.output },
              rules,
            );

            const usd = anthropicUsd(res.usage.model, res.usage) ?? 0;
            const thinkingTokens = res.meta?.thinkingTokens ?? 0;
            totalInput += res.usage.inputTokens;
            totalOutput += res.usage.outputTokens;
            totalThinking += thinkingTokens;
            totalCacheRead += res.usage.cacheReadTokens;
            totalCacheWrite += res.usage.cacheWriteTokens;
            totalLatency += res.usage.latencyMs;
            totalCalls += 1;
            totalUsd += usd;

            const sentFiles = decision.sendFileIds.map(
              (id) => sendableById.get(id)?.path ?? id,
            );
            const baseResult: Omit<TurnResult, "status" | "failures"> = {
              turn: i + 1,
              lead: currentTurn.lead,
              replies: decision.replies,
              reply: decision.reply,
              intent: res.output.intent,
              stage: decision.stage,
              state: decision.state,
              collected: decision.fields.collected,
              callTime: decision.fields.callTime,
              callNow: res.output.callNow,
              needsHuman: res.output.needsHuman,
              stoppedReason: decision.needsHuman?.reason ?? null,
              forbiddenTopic: res.output.forbiddenTopic,
              sentFiles,
              usage: res.usage,
              thinkingTokens,
              stopReason: res.meta?.stopReason ?? null,
              usd,
            };
            const graded = evaluateTurn(baseResult, currentTurn.expect);
            const turnResult: TurnResult = { ...baseResult, ...graded };
            turnResults.push(turnResult);

            const badge = turnResult.status === "pass" ? "PASS" : "FAIL";
            console.error(
              `[${model}] ${badge} ${scenarioId} T${i + 1}: stage=${decision.stage} intent=${res.output.intent} out=${res.usage.outputTokens}(think=${thinkingTokens}) ms=${res.usage.latencyMs}${turnResult.failures.length ? ` | ${turnResult.failures.join("; ")}` : ""}`,
            );

            history.push({ role: "assistant", body: decision.reply });
            thread = {
              ...thread,
              state: decision.state,
              stage: decision.stage,
              collected: decision.fields.collected,
              callTime: decision.fields.callTime,
              summary: decision.summary,
            };
          }

          const failures = turnResults.flatMap((turn) =>
            turn.failures.map((failure) => `T${turn.turn}: ${failure}`),
          );
          const status = failures.length === 0 ? "pass" : "fail";
          if (status === "fail") anyFailure = true;
          scenarioResults.push({
            id: scenarioId,
            title: runs > 1 ? `${scenario.title} (run ${run})` : scenario.title,
            rule: scenario.rule,
            origin: scenario.origin,
            status,
            failures,
            turns: turnResults,
          });
        }
      }

      const passed = scenarioResults.filter((s) => s.status === "pass").length;
      const perCallUsd = totalUsd / Math.max(1, totalCalls);
      const modelResult: ModelRunResult = {
        ok: true,
        summary: {
          calls: totalCalls,
          passed,
          total: scenarioResults.length,
          avgLatencyMs: Math.round(totalLatency / Math.max(1, totalCalls)),
          totalInput,
          totalOutput,
          totalThinking,
          totalCacheRead,
          totalCacheWrite,
          runUsd: Number(totalUsd.toFixed(5)),
          estUsdPer1200Calls: Number((perCallUsd * 1200).toFixed(2)),
          estUsdPer3000Calls: Number((perCallUsd * 3000).toFixed(2)),
        },
        scenarios: scenarioResults,
      };
      report.models[model] = modelResult;
    } catch (error) {
      anyFailure = true;
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[${model}] ERROR: ${message}`);
      report.models[model] = { ok: false, error: message };
    }
  }

  if (values.out) {
    fs.mkdirSync(path.dirname(path.resolve(values.out)), { recursive: true });
    fs.writeFileSync(values.out, JSON.stringify(report, null, 2));
    console.log(`JSON: ${path.resolve(values.out)}`);
  }

  if (values.html) {
    fs.mkdirSync(path.dirname(path.resolve(values.html)), { recursive: true });
    fs.writeFileSync(values.html, renderHtmlReport(report));
    console.log(`HTML: ${path.resolve(values.html)}`);
  }

  console.log("\nSummary:");
  for (const [model, result] of Object.entries(report.models)) {
    if (!result.ok) {
      console.log(`- ${model}: ERROR (${result.error})`);
    } else {
      const s = result.summary;
      const avgOut = Math.round(s.totalOutput / Math.max(1, s.calls));
      const avgThink = Math.round(
        (s.totalThinking ?? 0) / Math.max(1, s.calls),
      );
      console.log(
        `- ${model}: ${s.passed}/${s.total} pass | avg ${(s.avgLatencyMs / 1000).toFixed(1)}s | out ${avgOut}t (think ${avgThink}t) | run $${s.runUsd.toFixed(4)} | 1.2k/mo ~$${s.estUsdPer1200Calls.toFixed(2)} | 3k/mo ~$${s.estUsdPer3000Calls.toFixed(2)}`,
      );
    }
  }

  if (anyFailure && !values["no-fail-exit"]) {
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
