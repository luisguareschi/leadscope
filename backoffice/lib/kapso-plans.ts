import type { KapsoPlan, KapsoPlanTier, KapsoUsageStatus } from "./types";

export const KAPSO_PLAN_PRESETS = {
  free: {
    tier: "free" as const,
    label: "Free",
    monthlyMessageLimit: 2_000,
    monthlyPriceUsd: 0,
    overagePerMessageUsd: 0,
  },
  pro: {
    tier: "pro" as const,
    label: "Pro",
    monthlyMessageLimit: 100_000,
    monthlyPriceUsd: 25,
    overagePerMessageUsd: 0.002,
  },
  platform: {
    tier: "platform" as const,
    label: "Platform",
    monthlyMessageLimit: 1_000_000,
    monthlyPriceUsd: 299,
    overagePerMessageUsd: 0.001,
  },
} as const;

export const DEFAULT_KAPSO_PLAN: KapsoPlan = { tier: "free" };

export type ResolvedKapsoPlan = {
  tier: KapsoPlanTier;
  label: string;
  monthlyMessageLimit: number;
  monthlyPriceUsd: number;
  overagePerMessageUsd: number;
};

export function resolveKapsoPlan(plan?: KapsoPlan | null): ResolvedKapsoPlan {
  if (!plan || plan.tier === "free") return { ...KAPSO_PLAN_PRESETS.free };
  if (plan.tier === "pro") return { ...KAPSO_PLAN_PRESETS.pro };
  if (plan.tier === "platform") return { ...KAPSO_PLAN_PRESETS.platform };
  return {
    tier: "custom",
    label: plan.label.trim() || "Personalizado",
    monthlyMessageLimit: plan.monthlyMessageLimit,
    monthlyPriceUsd: plan.monthlyPriceUsd,
    overagePerMessageUsd: plan.overagePerMessageUsd,
  };
}

export function sameKapsoPlan(
  a?: KapsoPlan | null,
  b?: KapsoPlan | null,
): boolean {
  const ra = resolveKapsoPlan(a);
  const rb = resolveKapsoPlan(b);
  return (
    ra.tier === rb.tier &&
    ra.label === rb.label &&
    ra.monthlyMessageLimit === rb.monthlyMessageLimit &&
    ra.monthlyPriceUsd === rb.monthlyPriceUsd &&
    ra.overagePerMessageUsd === rb.overagePerMessageUsd
  );
}

export function kapsoStatusTone(
  status: KapsoUsageStatus,
): "ok" | "warning" | "error" {
  if (status === "critical") return "error";
  if (status === "warning") return "warning";
  return "ok";
}

const centsUsdFormat = new Intl.NumberFormat("es", {
  style: "currency",
  currency: "USD",
  currencyDisplay: "code",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const compactUsdFormat = new Intl.NumberFormat("es", {
  style: "currency",
  currency: "USD",
  currencyDisplay: "code",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export function formatCentsUsd(cents: number | null | undefined): string {
  if (cents == null) return "—";
  return centsUsdFormat.format(cents / 100);
}

export function formatCentsUsdCompact(
  cents: number | null | undefined,
): string {
  if (cents == null) return "—";
  return compactUsdFormat.format(cents / 100);
}

/** Parse a USD string (e.g. "250", "250.50", "250,50") into integer cents. Returns NaN if invalid. */
export function parseUsdToCents(raw: string): number {
  const cleaned = raw.trim().replace(",", ".");
  if (!cleaned) return Number.NaN;
  const value = Number(cleaned);
  if (!Number.isFinite(value) || value < 0) return Number.NaN;
  return Math.round(value * 100);
}

export function centsToUsdInput(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? String(dollars) : dollars.toFixed(2);
}

const monthLabelFormat = new Intl.DateTimeFormat("es", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

const shortMonthFormat = new Intl.DateTimeFormat("es", {
  month: "short",
  year: "2-digit",
  timeZone: "UTC",
});

/** Current calendar month in `YYYY-MM` (local browser time). */
export function currentYearMonth(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

export function isValidYearMonth(
  value: string | null | undefined,
): value is string {
  if (!value || !/^\d{4}-\d{2}$/.test(value)) return false;
  const month = Number(value.slice(5, 7));
  return month >= 1 && month <= 12;
}

export function shiftYearMonth(ym: string, deltaMonths: number): string {
  const [year, month] = ym.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + deltaMonths, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** "Diciembre 2026" */
export function formatYearMonth(ym: string): string {
  if (!isValidYearMonth(ym)) return ym;
  const [year, month] = ym.split("-").map(Number);
  const raw = monthLabelFormat.format(new Date(Date.UTC(year, month - 1, 1)));
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

/** "dic 26" */
export function formatYearMonthShort(ym: string): string {
  if (!isValidYearMonth(ym)) return ym;
  const [year, month] = ym.split("-").map(Number);
  return shortMonthFormat.format(new Date(Date.UTC(year, month - 1, 1)));
}
