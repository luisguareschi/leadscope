import Anthropic from "@anthropic-ai/sdk";
import type { EffortLevel } from "./types.js";

export type ModelOption = {
  value: string;
  label: string;
  legacy: boolean;
  supportsTemperature: boolean;
};

const LEGACY_TEMPERATURE_MODELS = new Set([
  "claude-haiku-4-5",
  "claude-sonnet-4",
  "claude-sonnet-4-0",
  "claude-sonnet-4-5",
  "claude-sonnet-4-6",
  "claude-opus-4",
  "claude-opus-4-0",
  "claude-opus-4-1",
  "claude-opus-4-5",
  "claude-opus-4-6",
]);

const FORCED_TOOL_CHOICE_MODELS = new Set([
  ...LEGACY_TEMPERATURE_MODELS,
  "claude-opus-4-7",
  "claude-opus-4-8",
]);

const EFFORT_SUPPORTED_MODELS = new Set([
  "claude-sonnet-4-6",
  "claude-opus-4-6",
  "claude-opus-4-7",
  "claude-opus-4-8",
  "claude-sonnet-5",
  "claude-opus-5",
  "claude-fable-5",
  "claude-mythos-5",
  "claude-haiku-5-5",
  "claude-sonnet-5-5",
  "claude-opus-5-5",
  "claude-fable-5-1",
  "claude-fable-5-2",
  "claude-mythos-5-1",
]);

/**
 * Models whose Anthropic API default reasoning effort is `high`. Capping them to `medium` in
 * real-time WhatsApp chat avoids excessive internal thinking tokens and latency while keeping
 * strong multi-table reasoning. Models that already default to `medium` (such as Haiku 5.5,
 * Opus 5.5, and Fable 5.2) are left untouched.
 */
const HIGH_DEFAULT_EFFORT_MODELS = new Set([
  "claude-sonnet-4-6",
  "claude-opus-4-6",
  "claude-opus-4-7",
  "claude-opus-4-8",
  "claude-sonnet-5",
  "claude-opus-5",
  "claude-fable-5",
  "claude-sonnet-5-5",
  "claude-fable-5-1",
]);

function normalizeModelId(model: string): string {
  return model
    .trim()
    .toLowerCase()
    .replace(/-\d{8}$/, "");
}

/**
 * Anthropic deprecated `temperature` on models released after Claude 4.6 (Opus 4.7+, 5+, 5.5+);
 * sending non-default values returns HTTP 400. Allowlisting older generations keeps future models
 * safe by default.
 */
export function modelSupportsTemperature(model: string): boolean {
  const base = normalizeModelId(model);
  return base.startsWith("claude-3-") || LEGACY_TEMPERATURE_MODELS.has(base);
}

/**
 * Claude 5.5+ models (Haiku 5.5, Sonnet 5.5, Opus 5.5, Fable 5.1+, and future generations) use
 * `tool_choice: "auto"` — Sonnet/Opus/Fable reject forced tool choice with HTTP 400, and Haiku
 * 5.5 disables adaptive thinking when forced tool choice is active. Allowlisting older generations
 * keeps future models safe and thinking-enabled by default.
 */
export function modelSupportsForcedToolChoice(model: string): boolean {
  const base = normalizeModelId(model);
  return base.startsWith("claude-3-") || FORCED_TOOL_CHOICE_MODELS.has(base);
}

/**
 * Legacy models (`claude-haiku-4-5`, `claude-sonnet-4-5`, `claude-3-*`, etc.) reject
 * `output_config.effort` with HTTP 400. Allowlisting verified generations ensures we never break
 * legacy or unrecognized models.
 */
export function modelSupportsEffort(model: string): boolean {
  const base = normalizeModelId(model);
  return EFFORT_SUPPORTED_MODELS.has(base);
}

/**
 * Default reasoning effort sent via `output_config.effort` when no explicit override is given.
 * Only models whose API default is `high` are capped; `claude-haiku-5-5` (default `medium`) and
 * unsupported legacy models return `undefined` so `output_config` is omitted.
 */
export function defaultEffortForModel(model: string): EffortLevel | undefined {
  const base = normalizeModelId(model);
  if (!EFFORT_SUPPORTED_MODELS.has(base)) return undefined;
  return HIGH_DEFAULT_EFFORT_MODELS.has(base) ? "medium" : undefined;
}

const FALLBACK_MODEL_SPECS: Array<Omit<ModelOption, "supportsTemperature">> = [
  { value: "claude-haiku-5-5", label: "Claude Haiku 5.5", legacy: false },
  { value: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", legacy: false },
  { value: "claude-opus-5-5", label: "Claude Opus 5.5", legacy: false },
  { value: "claude-fable-5-2", label: "Claude Fable 5.2", legacy: false },
  { value: "claude-fable-5-1", label: "Claude Fable 5.1", legacy: true },
  { value: "claude-haiku-4-5", label: "Claude Haiku 4.5", legacy: true },
  { value: "claude-sonnet-5", label: "Claude Sonnet 5", legacy: true },
  { value: "claude-sonnet-4-6", label: "Claude Sonnet 4.6", legacy: true },
  { value: "claude-opus-5", label: "Claude Opus 5", legacy: true },
  { value: "claude-opus-4-8", label: "Claude Opus 4.8", legacy: true },
  { value: "claude-fable-5", label: "Claude Fable 5", legacy: true },
];

/**
 * Shown when the company has no Anthropic key or the Models API does not answer. Current lineup
 * first, then the older models still served. `claude-haiku-5-5` is the default for new companies.
 */
export const FALLBACK_CLAUDE_MODELS: ModelOption[] = FALLBACK_MODEL_SPECS.map(
  (model) => ({
    ...model,
    supportsTemperature: modelSupportsTemperature(model.value),
  }),
);

const CURRENT = new Set(
  FALLBACK_CLAUDE_MODELS.filter((model) => !model.legacy).map((m) => m.value),
);

/** The models this key can call, newest first, from Anthropic's Models API. */
export async function listClaudeModels(
  apiKey: string,
  fetchImpl?: typeof fetch,
): Promise<ModelOption[]> {
  const client = new Anthropic({
    apiKey,
    fetch: fetchImpl,
    maxRetries: 0,
    timeout: 5_000,
  });
  const models: ModelOption[] = [];
  for await (const model of client.models.list({ limit: 100 })) {
    models.push({
      value: model.id,
      label: model.display_name || model.id,
      legacy: !CURRENT.has(model.id),
      supportsTemperature: modelSupportsTemperature(model.id),
    });
    if (models.length >= 200) break;
  }
  return models;
}
