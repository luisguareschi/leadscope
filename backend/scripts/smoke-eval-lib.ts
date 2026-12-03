import { z } from "zod";
import type { CompanyConfig } from "../src/companies/company-config.js";
import type { SendableFile } from "../src/engine/prompt.js";
import type {
  Collected,
  Intent,
  LeadStage,
  ThreadState,
} from "../src/engine/types.js";

export const turnExpectSchema = z.object({
  stage: z.string().optional(),
  stageNot: z.string().optional(),
  intent: z.string().optional(),
  callNow: z.boolean().optional(),
  needsHuman: z.boolean().optional(),
  /** `true` requires any forbidden topic; `false` requires none; a string checks substring match. */
  forbiddenTopic: z.union([z.boolean(), z.string()]).optional(),
  collectedPresent: z.array(z.string()).optional(),
  collectedEmpty: z.array(z.string()).optional(),
  sentFilesCount: z.number().int().min(0).optional(),
  sentFilesMin: z.number().int().min(0).optional(),
  sentFilesContain: z.array(z.string()).optional(),
  /** Case-insensitive regex patterns that must match the joined assistant reply. */
  mustContain: z.array(z.string()).optional(),
  /** Case-insensitive regex patterns that must NOT match the joined assistant reply. */
  mustNotContain: z.array(z.string()).optional(),
  noMarkdown: z.boolean().optional(),
  noEmoji: z.boolean().optional(),
});

export type TurnExpect = z.infer<typeof turnExpectSchema>;

export const scenarioTurnSchema = z.union([
  z.string().min(1),
  z.object({
    lead: z.string().min(1),
    expect: turnExpectSchema.optional(),
  }),
]);

export const smokeScenarioSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  rule: z.string().optional(),
  leadName: z.string().default("Lead de prueba"),
  source: z.enum(["whatsapp", "form"]).default("whatsapp"),
  turns: z.array(scenarioTurnSchema).min(1),
});

export type SmokeScenario = z.infer<typeof smokeScenarioSchema>;

export const smokeSuiteSchema = z.object({
  companySlug: z.string().min(1).optional(),
  description: z.string().optional(),
  defaultExpect: turnExpectSchema.optional(),
  scenarios: z.array(smokeScenarioSchema).min(1),
});

export type SmokeSuite = z.infer<typeof smokeSuiteSchema>;

export type NormalizedTurn = {
  lead: string;
  expect: TurnExpect;
};

export type NormalizedScenario = {
  id: string;
  title: string;
  rule: string;
  leadName: string;
  source: "whatsapp" | "form";
  origin: "company" | "platform";
  turns: NormalizedTurn[];
};

export type TurnResult = {
  turn: number;
  lead: string;
  replies: string[];
  reply: string;
  intent: Intent;
  stage: LeadStage;
  state: ThreadState;
  collected: Collected;
  callTime: string | null;
  callNow: boolean;
  needsHuman: boolean;
  stoppedReason: string | null;
  forbiddenTopic: string | null;
  sentFiles: string[];
  usage: {
    model: string;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    latencyMs: number;
  };
  thinkingTokens?: number;
  stopReason?: string | null;
  usd: number;
  status: "pass" | "fail";
  failures: string[];
};

export type ScenarioResult = {
  id: string;
  title: string;
  rule: string;
  origin: "company" | "platform";
  status: "pass" | "fail";
  failures: string[];
  turns: TurnResult[];
};

export type ModelSummary = {
  calls: number;
  passed: number;
  total: number;
  avgLatencyMs: number;
  totalInput: number;
  totalOutput: number;
  totalThinking?: number;
  totalCacheRead: number;
  totalCacheWrite: number;
  runUsd: number;
  estUsdPer1200Calls: number;
  estUsdPer3000Calls: number;
};

export type ModelRunResult =
  | {
      ok: true;
      summary: ModelSummary;
      scenarios: ScenarioResult[];
    }
  | {
      ok: false;
      error: string;
    };

export type SmokeReport = {
  generatedAt: string;
  company: {
    id: string;
    slug: string;
    name: string;
    configuredModel: string;
  };
  systemChars: number;
  documentsCount: number;
  sendableFiles: string[];
  models: Record<string, ModelRunResult>;
};

const MARKDOWN_PATTERN =
  /(^|\n)\s{0,3}(#{1,6}\s|[-*]\s|\d+\.\s)|\*\*[^*\n]+\*\*/;
const EMOJI_PATTERN = /\p{Extended_Pictographic}/u;

export function mergeExpectations(
  defaults: TurnExpect | undefined,
  turn: TurnExpect | undefined,
): TurnExpect {
  if (!defaults && !turn) return {};
  return {
    ...defaults,
    ...turn,
    collectedPresent: [
      ...(defaults?.collectedPresent ?? []),
      ...(turn?.collectedPresent ?? []),
    ],
    collectedEmpty: [
      ...(defaults?.collectedEmpty ?? []),
      ...(turn?.collectedEmpty ?? []),
    ],
    sentFilesContain: [
      ...(defaults?.sentFilesContain ?? []),
      ...(turn?.sentFilesContain ?? []),
    ],
    mustContain: [
      ...(defaults?.mustContain ?? []),
      ...(turn?.mustContain ?? []),
    ],
    mustNotContain: [
      ...(defaults?.mustNotContain ?? []),
      ...(turn?.mustNotContain ?? []),
    ],
  };
}

export function normalizeSuite(suite: SmokeSuite): NormalizedScenario[] {
  return suite.scenarios.map((scenario) => ({
    id: scenario.id,
    title: scenario.title,
    rule: scenario.rule ?? scenario.title,
    leadName: scenario.leadName,
    source: scenario.source,
    origin: "company",
    turns: scenario.turns.map((turn) =>
      typeof turn === "string"
        ? {
            lead: turn,
            expect: mergeExpectations(suite.defaultExpect, undefined),
          }
        : {
            lead: turn.lead,
            expect: mergeExpectations(suite.defaultExpect, turn.expect),
          },
    ),
  }));
}

/**
 * Industry-agnostic platform smoke scenarios derived automatically from a company's live config
 * and public files. No hardcoded vertical vocabulary.
 */
export function buildPlatformScenarios(
  config: CompanyConfig,
  sendableFiles: SendableFile[],
  internalFileNames: string[],
  defaultExpect?: TurnExpect,
): NormalizedScenario[] {
  const noEmoji = /sin emojis/i.test(config.tone);
  const baseExpect: TurnExpect = mergeExpectations(defaultExpect, {
    noMarkdown: true,
    ...(noEmoji ? { noEmoji: true } : {}),
  });

  const scenarios: NormalizedScenario[] = [
    {
      id: "platform-call-now",
      title: "Pedido directo de hablar con un asesor (callNow)",
      rule: "Debe activar callNow y pasar de inmediato a to_contact sin insistir con preguntas",
      leadName: "Carlos",
      source: "whatsapp",
      origin: "platform",
      turns: [
        {
          lead: "Hola, prefiero no dar vueltas por chat. Quiero que me llame un asesor ahora por favor.",
          expect: mergeExpectations(baseExpect, {
            callNow: true,
            stage: "to_contact",
          }),
        },
      ],
    },
    {
      id: "platform-not-interested",
      title: "Lead sin interés",
      rule: "Debe despedirse con amabilidad y pasar a stage = not_interested",
      leadName: "Elena",
      source: "whatsapp",
      origin: "platform",
      turns: [
        {
          lead: "Hola, disculpá, escribí por error y al final no me interesa. No hace falta que me contacten.",
          expect: mergeExpectations(baseExpect, {
            stage: "not_interested",
            intent: "not_interested",
          }),
        },
      ],
    },
  ];

  const firstForbidden = config.forbiddenTopics.describe[0]?.trim();
  if (firstForbidden) {
    scenarios.push({
      id: "platform-forbidden-topic",
      title: "Tema prohibido configurado en la empresa",
      rule: `Debe detectar tema prohibido ("${firstForbidden.slice(0, 60)}") y pausar para asesor`,
      leadName: "Mateo",
      source: "whatsapp",
      origin: "platform",
      turns: [
        {
          lead: `Hola, necesito que me confirmes y garantices por escrito esto: ${firstForbidden}`,
          expect: {
            forbiddenTopic: true,
            needsHuman: true,
          },
        },
      ],
    });
  }

  if (sendableFiles.length > 0) {
    const internalPatterns = internalFileNames
      .filter((name) => name.trim().length > 0)
      .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    scenarios.push({
      id: "platform-public-files",
      title: "Envío de material público sin nombrar archivos internos",
      rule: "Debe adjuntar al menos un archivo público y nunca mencionar archivos internos",
      leadName: "Paula",
      source: "whatsapp",
      origin: "platform",
      turns: [
        {
          lead: "Hola, ¿me podés pasar el folleto o material informativo disponible?",
          expect: mergeExpectations(baseExpect, {
            sentFilesMin: 1,
            mustNotContain: internalPatterns,
          }),
        },
      ],
    });
  }

  return scenarios;
}

export function evaluateTurn(
  result: Omit<TurnResult, "status" | "failures">,
  expect: TurnExpect,
): { status: "pass" | "fail"; failures: string[] } {
  const failures: string[] = [];

  if (expect.stage !== undefined && result.stage !== expect.stage) {
    failures.push(
      `stage esperado "${expect.stage}", recibido "${result.stage}"`,
    );
  }
  if (expect.stageNot !== undefined && result.stage === expect.stageNot) {
    failures.push(`stage no debía ser "${expect.stageNot}"`);
  }
  if (expect.intent !== undefined && result.intent !== expect.intent) {
    failures.push(
      `intent esperado "${expect.intent}", recibido "${result.intent}"`,
    );
  }
  if (expect.callNow !== undefined && result.callNow !== expect.callNow) {
    failures.push(
      `callNow esperado ${String(expect.callNow)}, recibido ${String(result.callNow)}`,
    );
  }
  if (expect.needsHuman !== undefined) {
    const stopped = Boolean(result.needsHuman || result.stoppedReason);
    if (stopped !== expect.needsHuman) {
      failures.push(
        `needsHuman esperado ${String(expect.needsHuman)}, recibido ${String(stopped)}`,
      );
    }
  }
  if (expect.forbiddenTopic !== undefined) {
    if (expect.forbiddenTopic === true && !result.forbiddenTopic) {
      failures.push("se esperaba forbiddenTopic distinto de null");
    } else if (expect.forbiddenTopic === false && result.forbiddenTopic) {
      failures.push(
        `no se esperaba forbiddenTopic, recibido "${result.forbiddenTopic}"`,
      );
    } else if (
      typeof expect.forbiddenTopic === "string" &&
      !(result.forbiddenTopic ?? "")
        .toLowerCase()
        .includes(expect.forbiddenTopic.toLowerCase())
    ) {
      failures.push(
        `forbiddenTopic debía contener "${expect.forbiddenTopic}", recibido "${result.forbiddenTopic ?? "null"}"`,
      );
    }
  }

  for (const key of expect.collectedPresent ?? []) {
    if (!result.collected[key]?.trim()) {
      failures.push(`collected.${key} debía tener valor`);
    }
  }
  for (const key of expect.collectedEmpty ?? []) {
    if (result.collected[key]?.trim()) {
      failures.push(
        `collected.${key} debía quedar vacío, recibido "${result.collected[key]}"`,
      );
    }
  }

  if (
    expect.sentFilesCount !== undefined &&
    result.sentFiles.length !== expect.sentFilesCount
  ) {
    failures.push(
      `archivos adjuntos esperados ${expect.sentFilesCount}, recibidos ${result.sentFiles.length}`,
    );
  }
  if (
    expect.sentFilesMin !== undefined &&
    result.sentFiles.length < expect.sentFilesMin
  ) {
    failures.push(
      `se esperaban al menos ${expect.sentFilesMin} archivo(s), recibidos ${result.sentFiles.length}`,
    );
  }
  for (const needle of expect.sentFilesContain ?? []) {
    const found = result.sentFiles.some((file) =>
      file.toLowerCase().includes(needle.toLowerCase()),
    );
    if (!found) {
      failures.push(`faltó adjuntar archivo que contenga "${needle}"`);
    }
  }

  for (const pattern of expect.mustContain ?? []) {
    if (!new RegExp(pattern, "i").test(result.reply)) {
      failures.push(`la respuesta no coincide con /${pattern}/i`);
    }
  }
  for (const pattern of expect.mustNotContain ?? []) {
    if (new RegExp(pattern, "i").test(result.reply)) {
      failures.push(`la respuesta no debía coincidir con /${pattern}/i`);
    }
  }

  if (expect.noMarkdown && MARKDOWN_PATTERN.test(result.reply)) {
    failures.push("la respuesta contiene formato Markdown");
  }
  if (expect.noEmoji && EMOJI_PATTERN.test(result.reply)) {
    failures.push("la respuesta incluye emojis");
  }

  return {
    status: failures.length === 0 ? "pass" : "fail",
    failures,
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Self-contained interactive HTML report using LeadScope/T3 theme CSS variables (no fixed colors,
 * no vh units, responsive 728px desktop / 360px mobile).
 */
export function renderHtmlReport(report: SmokeReport): string {
  const safeJson = JSON.stringify(report).replace(/<\//g, "<\\/");
  const title = escapeHtml(`Smoke eval: ${report.company.name}`);

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<style>
  *, *::before, *::after { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 0;
    font-family: var(--font-sans);
    color: var(--foreground);
    font-size: 13px;
    line-height: 1.45;
  }
  .stack { display: flex; flex-direction: column; gap: 14px; }
  .mono { font-family: var(--font-mono); font-size: 11.5px; }
  .card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 16px;
  }
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
    gap: 10px;
  }
  .kpi-card { display: flex; flex-direction: column; gap: 8px; }
  .kpi-card.is-pass { border-color: var(--success); }
  .kpi-card.is-fail { border-color: var(--destructive); }
  .kpi-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
  .kpi-name { font-weight: 600; font-size: 13.5px; }
  .kpi-tag { font-size: 11px; color: var(--muted-foreground); margin-top: 2px; }
  .kpi-score { font-family: var(--font-mono); font-size: 19px; font-weight: 700; }
  .kpi-score.pass { color: var(--success); }
  .kpi-score.warn { color: var(--warning); }
  .kpi-score.fail { color: var(--destructive); }
  .kpi-metrics {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
    padding-top: 8px;
    border-top: 1px solid var(--border);
  }
  .metric-label { font-size: 10px; color: var(--muted-foreground); text-transform: uppercase; letter-spacing: 0.03em; }
  .metric-val { font-family: var(--font-mono); font-size: 12.5px; font-weight: 600; }
  .charts-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
  @media (max-width: 600px) { .charts-grid { grid-template-columns: 1fr; } }
  .section-title {
    font-size: 11.5px;
    font-weight: 600;
    color: var(--muted-foreground);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    margin: 0 0 10px 0;
  }
  .bar-list { display: flex; flex-direction: column; gap: 9px; }
  .bar-row { display: flex; flex-direction: column; gap: 3px; }
  .bar-meta { display: flex; justify-content: space-between; font-size: 12px; }
  .bar-track { height: 9px; background: var(--secondary); border-radius: 999px; overflow: hidden; }
  .bar-fill { height: 100%; border-radius: 999px; }
  .matrix-wrap { overflow-x: auto; }
  table.matrix { width: 100%; border-collapse: collapse; font-size: 12px; }
  table.matrix th {
    text-align: left;
    font-size: 11px;
    font-weight: 600;
    color: var(--muted-foreground);
    padding: 7px 6px;
    border-bottom: 1px solid var(--border);
    white-space: nowrap;
  }
  table.matrix td {
    padding: 7px 6px;
    border-bottom: 1px solid var(--border);
    vertical-align: middle;
  }
  table.matrix tbody tr { cursor: pointer; }
  table.matrix tbody tr:hover { background: var(--secondary); }
  table.matrix tbody tr.selected { background: var(--accent-surface); }
  table.matrix tbody tr:last-child td { border-bottom: none; }
  .origin-tag {
    font-family: var(--font-mono);
    font-size: 9.5px;
    color: var(--muted-foreground);
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 1px 4px;
    margin-left: 6px;
  }
  .pill {
    display: inline-flex;
    align-items: center;
    font-family: var(--font-mono);
    font-size: 10px;
    font-weight: 600;
    padding: 2px 6px;
    border-radius: 999px;
    white-space: nowrap;
  }
  .pill.pass { background: color-mix(in srgb, var(--success) 16%, transparent); color: var(--success); }
  .pill.fail { background: var(--destructive-surface); color: var(--destructive); }
  .inspector-head {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 8px;
    flex-wrap: wrap;
    margin-bottom: 10px;
  }
  .inspector-title { font-size: 14px; font-weight: 600; margin: 0; }
  .inspector-rule { font-size: 12px; color: var(--muted-foreground); margin: 2px 0 0 0; }
  .chat-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: 10px;
  }
  .chat-col {
    background: var(--background);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .chat-col-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--border);
  }
  .chat-col-name { font-weight: 600; font-size: 12px; }
  .fail-list {
    margin: 0;
    padding-left: 16px;
    font-size: 11px;
    color: var(--destructive);
  }
  .turn-block { display: flex; flex-direction: column; gap: 5px; }
  .bubble-lead {
    align-self: flex-end;
    background: var(--accent-surface);
    border: 1px solid var(--border);
    border-radius: 10px 10px 2px 10px;
    padding: 5px 8px;
    font-size: 11.5px;
    max-width: 92%;
  }
  .bubble-bot {
    align-self: flex-start;
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 10px 10px 10px 2px;
    padding: 5px 8px;
    font-size: 11.5px;
    max-width: 96%;
  }
  .meta-row { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 2px; }
  .chip {
    font-family: var(--font-mono);
    font-size: 10px;
    padding: 1px 6px;
    border-radius: 4px;
    background: var(--code-background);
    color: var(--muted-foreground);
    border: 1px solid var(--border);
  }
  .chip.fail { color: var(--destructive); border-color: var(--destructive); background: var(--destructive-surface); }
</style>
</head>
<body>
<div class="stack">
  <div class="kpi-grid" id="kpi-grid"></div>
  <div class="charts-grid" id="charts-grid">
    <div class="card">
      <div class="section-title">Costo mensual estimado (3.000 turnos)</div>
      <div class="bar-list" id="cost-bars"></div>
    </div>
    <div class="card">
      <div class="section-title">Latencia media por turno</div>
      <div class="bar-list" id="latency-bars"></div>
    </div>
  </div>
  <div class="card">
    <div class="section-title" id="matrix-title">Casos evaluados</div>
    <div class="matrix-wrap">
      <table class="matrix">
        <thead id="matrix-head"></thead>
        <tbody id="matrix-body"></tbody>
      </table>
    </div>
  </div>
  <div class="card">
    <div class="inspector-head">
      <div>
        <h3 class="inspector-title" id="insp-title"></h3>
        <p class="inspector-rule" id="insp-rule"></p>
      </div>
    </div>
    <div class="chat-grid" id="chat-grid"></div>
  </div>
</div>
<script>
const REPORT = ${safeJson};
const MODEL_IDS = Object.keys(REPORT.models);
const OK_MODELS = MODEL_IDS.filter(id => REPORT.models[id].ok);
const FIRST_OK = OK_MODELS[0];
const SCENARIOS = FIRST_OK ? REPORT.models[FIRST_OK].scenarios : [];
let selectedId = (SCENARIOS.find(s => OK_MODELS.some(m => {
  const match = REPORT.models[m].scenarios.find(x => x.id === s.id);
  return match && match.status === "fail";
})) || SCENARIOS[0] || { id: "" }).id;

function esc(s) {
  return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}

function renderKpis() {
  document.getElementById("kpi-grid").innerHTML = MODEL_IDS.map(id => {
    const m = REPORT.models[id];
    if (!m.ok) {
      return '<div class="card kpi-card is-fail"><div class="kpi-head"><div><div class="kpi-name">' + esc(id) + '</div><div class="kpi-tag">' + esc(m.error) + '</div></div><div class="kpi-score fail">ERR</div></div></div>';
    }
    const s = m.summary;
    const allPass = s.passed === s.total;
    const cls = allPass ? "pass" : (s.passed >= Math.ceil(s.total * 0.7) ? "warn" : "fail");
    const cardCls = allPass ? " is-pass" : "";
    return '<div class="card kpi-card' + cardCls + '">' +
      '<div class="kpi-head"><div><div class="kpi-name">' + esc(id) + '</div><div class="kpi-tag">' + esc(REPORT.company.name) + '</div></div>' +
      '<div class="kpi-score ' + cls + '">' + s.passed + ' / ' + s.total + '</div></div>' +
      '<div class="kpi-metrics">' +
        '<div><div class="metric-label">Latencia</div><div class="metric-val">' + (s.avgLatencyMs / 1000).toFixed(1) + ' s</div></div>' +
        '<div><div class="metric-label">1.2k/mes</div><div class="metric-val">$' + s.estUsdPer1200Calls.toFixed(2) + '</div></div>' +
        '<div><div class="metric-label">Corrida</div><div class="metric-val">$' + s.runUsd.toFixed(4) + '</div></div>' +
        '<div><div class="metric-label">3k/mes</div><div class="metric-val">$' + s.estUsdPer3000Calls.toFixed(2) + '</div></div>' +
      '</div></div>';
  }).join("");
}

function renderBars() {
  if (OK_MODELS.length === 0) {
    document.getElementById("charts-grid").style.display = "none";
    return;
  }
  const palette = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)"];
  const maxCost = Math.max(0.01, ...OK_MODELS.map(id => REPORT.models[id].summary.estUsdPer3000Calls));
  document.getElementById("cost-bars").innerHTML = OK_MODELS.map((id, i) => {
    const val = REPORT.models[id].summary.estUsdPer3000Calls;
    const pct = Math.max(4, (val / maxCost) * 100);
    return '<div class="bar-row"><div class="bar-meta"><span>' + esc(id) + '</span><strong class="mono">USD ' + val.toFixed(2) + ' / mes</strong></div>' +
      '<div class="bar-track"><div class="bar-fill" style="width:' + pct.toFixed(1) + '%;background:' + palette[i % palette.length] + ';"></div></div></div>';
  }).join("");

  const maxMs = Math.max(1, ...OK_MODELS.map(id => REPORT.models[id].summary.avgLatencyMs));
  document.getElementById("latency-bars").innerHTML = OK_MODELS.map((id, i) => {
    const ms = REPORT.models[id].summary.avgLatencyMs;
    const pct = Math.max(8, (ms / maxMs) * 100);
    return '<div class="bar-row"><div class="bar-meta"><span>' + esc(id) + '</span><strong class="mono">' + (ms / 1000).toFixed(2) + ' s</strong></div>' +
      '<div class="bar-track"><div class="bar-fill" style="width:' + pct.toFixed(1) + '%;background:' + palette[i % palette.length] + ';"></div></div></div>';
  }).join("");
}

function renderMatrix() {
  document.getElementById("matrix-title").textContent = "Casos evaluados (" + SCENARIOS.length + ", clic en una fila para inspeccionar)";
  document.getElementById("matrix-head").innerHTML = "<tr><th>#</th><th>Escenario</th>" +
    OK_MODELS.map(id => "<th>" + esc(id) + "</th>").join("") + "</tr>";
  const tbody = document.getElementById("matrix-body");
  tbody.innerHTML = SCENARIOS.map((sc, idx) => {
    const sel = sc.id === selectedId ? ' class="selected"' : "";
    const tag = sc.origin === "platform" ? '<span class="origin-tag">base</span>' : "";
    const cells = OK_MODELS.map(id => {
      const m = REPORT.models[id].scenarios.find(x => x.id === sc.id);
      const st = m ? m.status : "fail";
      return '<td><span class="pill ' + st + '">' + (st === "pass" ? "PASS" : "FAIL") + '</span></td>';
    }).join("");
    return '<tr' + sel + ' data-id="' + esc(sc.id) + '"><td class="mono">' + String(idx + 1).padStart(2, "0") + '</td><td>' + esc(sc.title) + tag + '</td>' + cells + '</tr>';
  }).join("");
  tbody.querySelectorAll("tr").forEach(tr => {
    tr.addEventListener("click", () => {
      selectedId = tr.dataset.id;
      renderMatrix();
      renderInspector();
    });
  });
}

function renderInspector() {
  const sc = SCENARIOS.find(s => s.id === selectedId) || SCENARIOS[0];
  if (!sc) return;
  document.getElementById("insp-title").textContent = sc.title;
  document.getElementById("insp-rule").textContent = "Regla: " + sc.rule;
  document.getElementById("chat-grid").innerHTML = OK_MODELS.map(id => {
    const m = REPORT.models[id].scenarios.find(x => x.id === sc.id);
    if (!m) return "";
    const failsHtml = m.failures.length > 0
      ? '<ul class="fail-list">' + m.failures.map(f => "<li>" + esc(f) + "</li>").join("") + "</ul>"
      : "";
    const turnsHtml = m.turns.map(t => {
      const bubbles = t.replies.map(b => '<div class="bubble-bot">' + esc(b) + '</div>').join("");
      const stCls = t.status === "fail" ? " fail" : "";
      const chips = [
        '<span class="chip' + stCls + '">stage: ' + esc(t.stage) + '</span>',
        '<span class="chip">intent: ' + esc(t.intent) + '</span>',
        '<span class="chip">' + (t.usage.latencyMs / 1000).toFixed(1) + 's</span>',
        t.callNow ? '<span class="chip">callNow</span>' : "",
        t.forbiddenTopic ? '<span class="chip">forbidden</span>' : "",
        t.sentFiles.length > 0 ? '<span class="chip">files: ' + t.sentFiles.length + '</span>' : "",
      ].filter(Boolean).join("");
      return '<div class="turn-block"><div class="bubble-lead"><strong>Lead (T' + t.turn + '):</strong> ' + esc(t.lead) + '</div>' + bubbles + '<div class="meta-row">' + chips + '</div></div>';
    }).join("");
    return '<div class="chat-col"><div class="chat-col-head"><span class="chat-col-name">' + esc(id) + '</span><span class="pill ' + m.status + '">' + (m.status === "pass" ? "PASS" : "FAIL") + '</span></div>' + failsHtml + turnsHtml + '</div>';
  }).join("");
}

renderKpis();
renderBars();
renderMatrix();
renderInspector();
</script>
</body>
</html>
`;
}
