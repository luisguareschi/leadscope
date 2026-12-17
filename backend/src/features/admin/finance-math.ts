import { badRequest, conflict } from "../../lib/http-error.js";
import { prevMonth } from "./month-math.js";

export function usdToCents(usd: number): number {
  return Math.round(usd * 100);
}

export type BillingEligibility = {
  status: string;
  monthlyFeeCents: number;
  billingStartMonth: string | null;
};

/** Whether an active (non-archived) company's billing profile should generate a subscription charge in `month`. */
export function isBillingActiveForMonth(
  profile: BillingEligibility | null | undefined,
  month: string,
): boolean {
  if (!profile) return false;
  if (profile.status !== "active") return false;
  if (profile.monthlyFeeCents <= 0) return false;
  if (!profile.billingStartMonth) return false;
  if (profile.billingStartMonth > month) {
    return false;
  }
  return true;
}

export type AnthropicBillingEligibility = Pick<
  BillingEligibility,
  "status" | "billingStartMonth"
> & {
  anthropicPaidByPlatform: boolean;
};

/**
 * Whether an active (non-archived) company should generate a reimbursable
 * `anthropic_reimbursement` charge in `month` (gated on active billing window).
 */
export function isAnthropicRebillingActiveForMonth(
  profile: AnthropicBillingEligibility | null | undefined,
  month: string,
): boolean {
  if (!profile) return false;
  if (!profile.anthropicPaidByPlatform) return false;
  if (profile.status !== "active") return false;
  if (!profile.billingStartMonth) return false;
  return profile.billingStartMonth <= month;
}

/**
 * Whether the platform covers this company's Anthropic API spend in `month`
 * (includes trial/paused accounts with `anthropicPaidByPlatform = true`,
 * while excluding pre-billing historical months before `billingStartMonth`).
 */
export function isAnthropicAbsorbedForMonth(
  profile:
    | Pick<
        AnthropicBillingEligibility,
        "anthropicPaidByPlatform" | "billingStartMonth"
      >
    | null
    | undefined,
  month: string,
): boolean {
  if (!profile?.anthropicPaidByPlatform) return false;
  if (profile.billingStartMonth && profile.billingStartMonth > month) {
    return false;
  }
  return true;
}

export type BillingChargeForSummary = {
  status: "pending" | "paid" | "waived";
  amountCents: number;
  overdue: boolean;
};

export type BillingSummary = {
  mrrCents: number;
  billedCents: number;
  collectedCents: number;
  pendingCents: number;
  overdueCents: number;
  overdueCount: number;
  paidCount: number;
  pendingCount: number;
};

export function computeBillingSummary(
  mrrCents: number,
  charges: readonly BillingChargeForSummary[],
): BillingSummary {
  let billedCents = 0;
  let collectedCents = 0;
  let pendingCents = 0;
  let overdueCents = 0;
  let overdueCount = 0;
  let paidCount = 0;
  let pendingCount = 0;

  for (const charge of charges) {
    if (charge.status !== "waived") {
      billedCents += charge.amountCents;
    }
    if (charge.status === "paid") {
      collectedCents += charge.amountCents;
      paidCount += 1;
    } else if (charge.status === "pending") {
      pendingCents += charge.amountCents;
      pendingCount += 1;
      if (charge.overdue) {
        overdueCents += charge.amountCents;
        overdueCount += 1;
      }
    }
  }

  return {
    mrrCents,
    billedCents,
    collectedCents,
    pendingCents,
    overdueCents,
    overdueCount,
    paidCount,
    pendingCount,
  };
}

export type PlatformCostRecord = {
  name: string;
  category:
    "infrastructure" | "ai" | "messaging" | "domain" | "software" | "other";
  frequency: "monthly" | "yearly" | "one_time";
  amountCents: number;
  startMonth: string;
  endMonth: string | null;
  notes: string | null;
};

export type PlatformCostPatch = {
  name?: string;
  category?: PlatformCostRecord["category"];
  frequency?: PlatformCostRecord["frequency"];
  amountCents?: number;
  startMonth?: string;
  endMonth?: string | null;
  notes?: string | null;
  effectiveFromMonth?: string;
};

export type CostUpdatePlan =
  | {
      mode: "split";
      previousEndMonth: string;
      newCost: PlatformCostRecord;
    }
  | {
      mode: "update";
      updatedCost: PlatformCostRecord;
    };

/**
 * Computes whether a `PATCH /internal/admin/costs/:costId` should split the cost at
 * `effectiveFromMonth` (preserving historical months) or update it in place.
 */
export function planPlatformCostUpdate(
  existing: PlatformCostRecord,
  patch: PlatformCostPatch,
): CostUpdatePlan {
  if (
    patch.effectiveFromMonth &&
    patch.effectiveFromMonth > existing.startMonth &&
    existing.frequency !== "one_time"
  ) {
    if (
      existing.endMonth !== null &&
      existing.endMonth < patch.effectiveFromMonth
    ) {
      throw conflict("Este costo ya fue cerrado antes del mes seleccionado.");
    }
    const newFrequency = patch.frequency ?? existing.frequency;
    const newStartMonth = patch.effectiveFromMonth;
    const newEndMonth =
      newFrequency === "one_time"
        ? newStartMonth
        : patch.endMonth !== undefined
          ? patch.endMonth
          : existing.endMonth && existing.endMonth >= newStartMonth
            ? existing.endMonth
            : null;

    if (newEndMonth !== null && newEndMonth < newStartMonth) {
      throw badRequest(
        "El mes de fin no puede ser anterior al mes de vigencia.",
      );
    }

    const cutMonth = prevMonth(newStartMonth);
    const previousEndMonth =
      existing.endMonth && existing.endMonth < cutMonth
        ? existing.endMonth
        : cutMonth;

    return {
      mode: "split",
      previousEndMonth,
      newCost: {
        name: patch.name ?? existing.name,
        category: patch.category ?? existing.category,
        frequency: newFrequency,
        amountCents: patch.amountCents ?? existing.amountCents,
        startMonth: newStartMonth,
        endMonth: newEndMonth,
        notes:
          patch.notes !== undefined
            ? patch.notes?.trim() || null
            : existing.notes,
      },
    };
  }

  const nextFrequency = patch.frequency ?? existing.frequency;
  const nextStartMonth = patch.startMonth ?? existing.startMonth;
  const nextEndMonth =
    nextFrequency === "one_time"
      ? nextStartMonth
      : patch.endMonth !== undefined
        ? patch.endMonth
        : existing.endMonth;

  if (nextEndMonth !== null && nextEndMonth < nextStartMonth) {
    throw badRequest("El mes de fin no puede ser anterior al mes de inicio.");
  }

  return {
    mode: "update",
    updatedCost: {
      name: patch.name ?? existing.name,
      category: patch.category ?? existing.category,
      frequency: nextFrequency,
      amountCents: patch.amountCents ?? existing.amountCents,
      startMonth: nextStartMonth,
      endMonth: nextEndMonth,
      notes:
        patch.notes !== undefined
          ? patch.notes?.trim() || null
          : existing.notes,
    },
  };
}
