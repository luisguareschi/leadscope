import {
  kapsoUsageStatus,
  resolveKapsoPlan,
  type KapsoPlan,
  type KapsoPlanTier,
  type KapsoUsageStatus,
} from "../../companies/kapso-plan.js";
import { localParts } from "./time-zone.js";

/**
 * Anthropic list prices, checked 3 Dec 2026. Update when Anthropic changes prices.
 * USD per million tokens. `input` is the uncached input price: `LlmUsage.inputTokens`
 * stores Anthropic's `input_tokens`, which does not include cache read or cache write.
 */
export const ANTHROPIC_TOKEN_PRICES_USD_PER_MILLION = {
  "claude-haiku-4-5": { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
  // Rates for prompts up to 100k tokens (LeadScope prompts stay well below 100k).
  "claude-haiku-5-5": {
    input: 0.1,
    output: 0.5,
    cacheRead: 0.01,
    cacheWrite: 0.125,
  },
  "claude-sonnet-4-6": {
    input: 3,
    output: 15,
    cacheRead: 0.3,
    cacheWrite: 3.75,
  },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  "claude-sonnet-5-5": {
    input: 2,
    output: 10,
    cacheRead: 0.1,
    cacheWrite: 2.5,
  },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-fable-5": { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 },
  "claude-fable-5-1": {
    input: 10,
    output: 50,
    cacheRead: 0.25,
    cacheWrite: 12.5,
  },
  "claude-fable-5-2": {
    input: 8,
    output: 40,
    cacheRead: 0.2,
    cacheWrite: 10,
  },
} as const;

type TokenPrice =
  (typeof ANTHROPIC_TOKEN_PRICES_USD_PER_MILLION)[keyof typeof ANTHROPIC_TOKEN_PRICES_USD_PER_MILLION];

export type TokenCounts = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};

/** `LlmUsage.model` is the response's model, which can be a dated snapshot (`claude-haiku-4-5-20251001`). */
function priceFor(model: string): TokenPrice | null {
  const id = model.replace(/-\d{8}$/, "");
  if (!(id in ANTHROPIC_TOKEN_PRICES_USD_PER_MILLION)) return null;
  return ANTHROPIC_TOKEN_PRICES_USD_PER_MILLION[
    id as keyof typeof ANTHROPIC_TOKEN_PRICES_USD_PER_MILLION
  ];
}

export function anthropicUsd(
  model: string,
  tokens: TokenCounts,
): number | null {
  const price = priceFor(model);
  if (!price) return null;
  return (
    (tokens.inputTokens * price.input +
      tokens.outputTokens * price.output +
      tokens.cacheReadTokens * price.cacheRead +
      tokens.cacheWriteTokens * price.cacheWrite) /
    1_000_000
  );
}

export type ModelUsage = TokenCounts & { model: string; calls: number };

export type AnthropicSpend = {
  usd: number | null;
  calls: number;
  byModel: (ModelUsage & { usd: number | null })[];
  unpricedModels: string[];
};

export type DetailedAnthropicSpend = AnthropicSpend & {
  /** Spend from real lead conversations (`LlmUsage.threadId != null`). */
  realUsd: number | null;
  /** Spend from Probar asistente (`LlmUsage.threadId == null`). */
  testUsd: number | null;
  realCalls: number;
  testCalls: number;
};

export function anthropicSpend(rows: ModelUsage[]): AnthropicSpend {
  const byModel = rows
    .map((row) => ({ ...row, usd: anthropicUsd(row.model, row) }))
    .sort((a, b) => a.model.localeCompare(b.model));
  const calls = byModel.reduce((sum, row) => sum + row.calls, 0);
  if (byModel.length === 0) {
    return { usd: 0, calls: 0, byModel: [], unpricedModels: [] };
  }
  const unpricedModels = byModel
    .filter((row) => row.usd === null)
    .map((row) => row.model);
  const priced = byModel.flatMap((row) => (row.usd === null ? [] : [row.usd]));
  return {
    usd: priced.length === 0 ? null : priced.reduce((sum, usd) => sum + usd, 0),
    calls,
    byModel,
    unpricedModels,
  };
}

/** Combine real-lead and test-chat usage while preserving each bucket's own total and call count. */
export function mergeAnthropicSpend(
  realRows: ModelUsage[],
  testRows: ModelUsage[],
): DetailedAnthropicSpend {
  const real = anthropicSpend(realRows);
  const test = anthropicSpend(testRows);
  const merged = new Map<string, ModelUsage>();
  for (const row of [...realRows, ...testRows]) {
    const existing = merged.get(row.model);
    if (existing) {
      existing.calls += row.calls;
      existing.inputTokens += row.inputTokens;
      existing.outputTokens += row.outputTokens;
      existing.cacheReadTokens += row.cacheReadTokens;
      existing.cacheWriteTokens += row.cacheWriteTokens;
    } else {
      merged.set(row.model, { ...row });
    }
  }
  const combined = anthropicSpend([...merged.values()]);
  return {
    ...combined,
    realUsd: real.usd,
    testUsd: test.usd,
    realCalls: real.calls,
    testCalls: test.calls,
  };
}

/** Meta, Uruguay (Rest of Latin America), from 1 Oct 2026. Estimate only. */
export const WHATSAPP_TEMPLATE_USD = 0.085;
export const WHATSAPP_SERVICE_USD = 0.0113;
export const WHATSAPP_FREE_SERVICE_PER_MONTH = 1000;

export type WhatsappSpend = {
  usd: number;
  templates: number;
  serviceMessages: number;
  freeServiceMessages: number;
  billableServiceMessages: number;
};

export type WhatsappSpendOptions = {
  /** Calendar month (`YYYY-MM`) of `range.from`, when the range starts mid-month. */
  firstMonth?: string;
  /** Non-failed service messages already sent earlier in `firstMonth` before `range.start`. */
  priorServiceInFirstMonth?: number;
};

/**
 * `templates` is non-failed template sends (every template is priced as marketing).
 * `serviceSentAt` is non-failed free-form outbound. The 1,000 free service
 * messages apply once per calendar month in `timeZone`; `priorServiceInFirstMonth`
 * accounts for quota already consumed before a mid-month `range.from`.
 */
export function whatsappSpend(
  templates: number,
  serviceSentAt: Date[],
  timeZone: string,
  options?: WhatsappSpendOptions,
): WhatsappSpend {
  const byMonth = new Map<string, number>();
  for (const sentAt of serviceSentAt) {
    const month = localParts(sentAt, timeZone).dateStr.slice(0, 7);
    byMonth.set(month, (byMonth.get(month) ?? 0) + 1);
  }
  let freeServiceMessages = 0;
  let billableServiceMessages = 0;
  for (const [month, count] of byMonth.entries()) {
    const prior =
      options?.firstMonth === month
        ? Math.max(0, options.priorServiceInFirstMonth ?? 0)
        : 0;
    const remainingFree = Math.max(0, WHATSAPP_FREE_SERVICE_PER_MONTH - prior);
    const free = Math.min(remainingFree, count);
    freeServiceMessages += free;
    billableServiceMessages += count - free;
  }
  return {
    usd:
      templates * WHATSAPP_TEMPLATE_USD +
      billableServiceMessages * WHATSAPP_SERVICE_USD,
    templates,
    serviceMessages: serviceSentAt.length,
    freeServiceMessages,
    billableServiceMessages,
  };
}

/** Two decimal places. Line items stay unrounded; only the combined total uses this. */
export function roundUsd(value: number): number {
  return Math.round(value * 100) / 100;
}

export type KapsoSpendMetrics = {
  tier: KapsoPlanTier;
  label: string;
  monthlyMessageLimit: number;
  monthlyPriceUsd: number;
  overagePerMessageUsd: number;
  currentMonthMessages: number;
  usageRatio: number;
  status: KapsoUsageStatus;
  projectedMonthMessages: number | null;
  overageMessages: number;
  overageUsd: number;
  rangeUsd: number;
};

export type KapsoSpendInput = {
  plan?: KapsoPlan | null;
  currentMonthMessages: number;
  rangeFrom: string;
  rangeTo: string;
  rangeDays: number;
  todayStr: string;
};

function daysInCalendarMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function isExactSingleCalendarMonth(from: string, to: string): boolean {
  if (from.slice(0, 7) !== to.slice(0, 7)) return false;
  if (from.slice(8, 10) !== "01") return false;
  const year = Number(from.slice(0, 4));
  const month = Number(from.slice(5, 7));
  return Number(to.slice(8, 10)) === daysInCalendarMonth(year, month);
}

/**
 * Estimates Kapso plan usage and monthly/range cost. Fixed monthly base fee applies
 * directly when the selected range is an exact single calendar month, or prorated by
 * `rangeDays / 30` otherwise. Overage is computed from the current calendar month's messages.
 */
export function kapsoSpend(input: KapsoSpendInput): KapsoSpendMetrics {
  const plan = resolveKapsoPlan(input.plan);
  const currentMonthMessages = Math.max(0, input.currentMonthMessages);
  const usageRatio =
    plan.monthlyMessageLimit > 0
      ? currentMonthMessages / plan.monthlyMessageLimit
      : 0;
  const status = kapsoUsageStatus(usageRatio);
  const overageMessages = Math.max(
    0,
    currentMonthMessages - plan.monthlyMessageLimit,
  );
  const overageUsd = overageMessages * plan.overagePerMessageUsd;
  const currentMonthKey = input.todayStr.slice(0, 7);
  const rangeOverlapsCurrentMonth =
    input.rangeFrom.slice(0, 7) <= currentMonthKey &&
    input.rangeTo.slice(0, 7) >= currentMonthKey;
  const appliedOverageUsd = rangeOverlapsCurrentMonth ? overageUsd : 0;

  const rangeUsd =
    plan.monthlyPriceUsd === 0 && appliedOverageUsd === 0
      ? 0
      : isExactSingleCalendarMonth(input.rangeFrom, input.rangeTo)
        ? plan.monthlyPriceUsd + appliedOverageUsd
        : plan.monthlyPriceUsd * (input.rangeDays / 30) + appliedOverageUsd;

  const todayYear = Number(input.todayStr.slice(0, 4));
  const todayMonth = Number(input.todayStr.slice(5, 7));
  const dayOfMonth = Number(input.todayStr.slice(8, 10));
  const totalDaysInMonth = daysInCalendarMonth(todayYear, todayMonth);
  const projectedMonthMessages =
    dayOfMonth >= 2
      ? Math.round((currentMonthMessages / dayOfMonth) * totalDaysInMonth)
      : null;

  return {
    tier: plan.tier,
    label: plan.label,
    monthlyMessageLimit: plan.monthlyMessageLimit,
    monthlyPriceUsd: plan.monthlyPriceUsd,
    overagePerMessageUsd: plan.overagePerMessageUsd,
    currentMonthMessages,
    usageRatio,
    status,
    projectedMonthMessages,
    overageMessages,
    overageUsd,
    rangeUsd,
  };
}
