import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildPlatformScenarios,
  evaluateTurn,
  normalizeSuite,
  renderHtmlReport,
  smokeSuiteSchema,
  type SmokeReport,
  type TurnResult,
} from "../../scripts/smoke-eval-lib.js";
import { parseCompanyConfig } from "../../src/companies/company-config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");

function turn(
  overrides: Partial<Omit<TurnResult, "status" | "failures">> = {},
): Omit<TurnResult, "status" | "failures"> {
  return {
    turn: 1,
    lead: "Hola",
    replies: ["Hola, ¿qué rango de precios estás buscando?"],
    reply: "Hola, ¿qué rango de precios estás buscando?",
    intent: "continue",
    stage: "qualifying",
    state: "qualify",
    collected: {},
    callTime: null,
    callNow: false,
    needsHuman: false,
    stoppedReason: null,
    forbiddenTopic: null,
    sentFiles: [],
    usage: {
      model: "claude-sonnet-5-5",
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 1000,
      cacheWriteTokens: 0,
      latencyMs: 1200,
    },
    usd: 0.001,
    ...overrides,
  };
}

describe("smoke-eval-lib", () => {
  it("evaluates stage, intent, collected, files, regexes, markdown, and emojis", () => {
    const passing = evaluateTurn(
      turn({
        stage: "disqualified",
        intent: "disqualified",
        reply: "Nuestros apartamentos parten desde USD 105.300.",
        sentFiles: ["Proyectos / Brochure Altamira Libertad.pdf"],
      }),
      {
        stage: "disqualified",
        intent: "disqualified",
        collectedEmpty: ["budget"],
        sentFilesCount: 1,
        sentFilesContain: ["Libertad"],
        mustContain: ["USD 105\\.300"],
        mustNotContain: ["presupuesto"],
        noMarkdown: true,
        noEmoji: true,
      },
    );
    expect(passing).toEqual({ status: "pass", failures: [] });

    const failing = evaluateTurn(
      turn({
        stage: "to_contact",
        intent: "continue",
        collected: { budget: "sin confirmar" },
        reply: "**Hola** 😊 ¿Cuál es tu presupuesto?",
      }),
      {
        stage: "qualifying",
        collectedEmpty: ["budget"],
        mustNotContain: ["presupuesto"],
        noMarkdown: true,
        noEmoji: true,
      },
    );
    expect(failing.status).toBe("fail");
    expect(failing.failures).toHaveLength(5);
  });

  it("builds industry-agnostic platform scenarios from company config and public files", () => {
    const config = parseCompanyConfig({
      language: "es-UY",
      tone: "Español claro. Sin emojis salvo que el lead los use.",
      collect: [
        {
          key: "need",
          name: "Necesidad",
          description: "Qué necesita el cliente",
          required: false,
        },
      ],
      forbiddenTopics: { describe: ["Garantías de retorno futuro"] },
      messages: {
        nonText: "Solo texto.",
        fallback: "Un asesor te contactará.",
        needsHuman: "Te paso con un asesor.",
      },
    });

    const scenarios = buildPlatformScenarios(
      config,
      [
        {
          id: "file-1",
          path: "Catalogo.pdf",
          format: "pdf",
          description: null,
        },
      ],
      ["Precios-Internos.xlsx"],
    );

    expect(scenarios.map((s) => s.id)).toEqual([
      "platform-call-now",
      "platform-not-interested",
      "platform-forbidden-topic",
      "platform-public-files",
    ]);
    const serialized = JSON.stringify(scenarios).toLowerCase();
    expect(serialized).not.toContain("apartamento");
    expect(serialized).not.toContain("dormitorio");
    expect(serialized).not.toContain("altamira");
    expect(scenarios[3]?.turns[0]?.expect.mustNotContain).toContain(
      "Precios-Internos\\.xlsx",
    );
    expect(scenarios[0]?.turns[0]?.expect.noEmoji).toBe(true);
  });

  it("renders a valid self-contained HTML report with escaped JSON and valid inline JS", () => {
    const report: SmokeReport = {
      generatedAt: "2026-12-02T12:00:00.000Z",
      company: {
        id: "comp-1",
        slug: "demo-co",
        name: "Demo </script> Co",
        configuredModel: "claude-sonnet-5-5",
      },
      systemChars: 12000,
      documentsCount: 2,
      sendableFiles: ["Brochure.pdf"],
      models: {
        "claude-sonnet-5-5": {
          ok: true,
          summary: {
            calls: 1,
            passed: 1,
            total: 1,
            avgLatencyMs: 1200,
            totalInput: 100,
            totalOutput: 50,
            totalCacheRead: 1000,
            totalCacheWrite: 0,
            runUsd: 0.001,
            estUsdPer1200Calls: 1.2,
            estUsdPer3000Calls: 3.0,
          },
          scenarios: [
            {
              id: "01-test",
              title: "Test case",
              rule: "Rule",
              origin: "company",
              status: "pass",
              failures: [],
              turns: [{ ...turn(), status: "pass", failures: [] }],
            },
          ],
        },
      },
    };

    const html = renderHtmlReport(report);
    expect(html).not.toContain("Demo </script> Co");
    const match = html.match(/<script>([\s\S]*)<\/script>/);
    expect(match?.[1]).toBeTruthy();
    expect(() => new Function(match![1]!)).not.toThrow();
  });

  it("validates every committed suite JSON in .agents/skills/smoke-eval/suites", () => {
    const suitesDir = path.join(REPO_ROOT, ".agents/skills/smoke-eval/suites");
    const files = fs
      .readdirSync(suitesDir)
      .filter((name) => name.endsWith(".json"));
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const raw = JSON.parse(
        fs.readFileSync(path.join(suitesDir, file), "utf8"),
      ) as unknown;
      const parsed = smokeSuiteSchema.parse(raw);
      const normalized = normalizeSuite(parsed);
      expect(normalized.length).toBeGreaterThan(0);
    }
  });
});
