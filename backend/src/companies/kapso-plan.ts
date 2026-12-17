import { z } from "zod";

export const KAPSO_PLAN_TIERS = ["free", "pro", "platform", "custom"] as const;
export type KapsoPlanTier = (typeof KAPSO_PLAN_TIERS)[number];

/**
 * Published Kapso plans (checked 17 Dec 2026 on kapso.com).
 * `custom` stores its own monthly limit, base price, and overage rate.
 */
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

export const kapsoPlanSchema = z.discriminatedUnion("tier", [
  z.object({ tier: z.literal("free") }),
  z.object({ tier: z.literal("pro") }),
  z.object({ tier: z.literal("platform") }),
  z.object({
    tier: z.literal("custom"),
    label: z.string().trim().min(1).max(60).default("Personalizado"),
    monthlyMessageLimit: z.number().int().min(1).max(100_000_000),
    monthlyPriceUsd: z.number().min(0).max(100_000),
    overagePerMessageUsd: z.number().min(0).max(1).default(0),
  }),
]);

export type KapsoPlan = z.infer<typeof kapsoPlanSchema>;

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

export type KapsoUsageStatus = "ok" | "warning" | "critical";

export const KAPSO_WARNING_RATIO = 0.8;
export const KAPSO_CRITICAL_RATIO = 0.95;

export function kapsoUsageStatus(usageRatio: number): KapsoUsageStatus {
  if (usageRatio >= KAPSO_CRITICAL_RATIO) return "critical";
  if (usageRatio >= KAPSO_WARNING_RATIO) return "warning";
  return "ok";
}
