import { describe, expect, it } from "vitest";
import {
  KAPSO_PLAN_PRESETS,
  kapsoUsageStatus,
  resolveKapsoPlan,
} from "../../src/companies/kapso-plan.js";
import {
  computeBillingSummary,
  isAnthropicAbsorbedForMonth,
  isAnthropicRebillingActiveForMonth,
  isBillingActiveForMonth,
  planPlatformCostUpdate,
  usdToCents,
} from "../../src/features/admin/finance-math.js";
import {
  PLATFORM_TIME_ZONE,
  billingDueDate,
  currentMonthInTz,
  isChargeOverdue,
  monthBoundsUtc,
  monthEndDueDate,
  monthlyCostCentsForMonth,
  monthsRange,
  prevMonth,
  recentMonths,
} from "../../src/features/admin/month-math.js";
import { kapsoSpend } from "../../src/features/metrics/pricing.js";

describe("resolveKapsoPlan and kapsoUsageStatus", () => {
  it("resolves presets, defaults null/undefined to free, and trims custom plans", () => {
    expect(resolveKapsoPlan(null)).toEqual(KAPSO_PLAN_PRESETS.free);
    expect(resolveKapsoPlan(undefined)).toEqual(KAPSO_PLAN_PRESETS.free);
    expect(resolveKapsoPlan({ tier: "pro" })).toEqual(KAPSO_PLAN_PRESETS.pro);
    expect(resolveKapsoPlan({ tier: "platform" })).toEqual(
      KAPSO_PLAN_PRESETS.platform,
    );
    expect(
      resolveKapsoPlan({
        tier: "custom",
        label: "  Enterprise  ",
        monthlyMessageLimit: 500_000,
        monthlyPriceUsd: 150,
        overagePerMessageUsd: 0.0015,
      }),
    ).toEqual({
      tier: "custom",
      label: "Enterprise",
      monthlyMessageLimit: 500_000,
      monthlyPriceUsd: 150,
      overagePerMessageUsd: 0.0015,
    });
  });

  it("classifies usage ratio thresholds into ok, warning, and critical", () => {
    expect(kapsoUsageStatus(0)).toBe("ok");
    expect(kapsoUsageStatus(0.799)).toBe("ok");
    expect(kapsoUsageStatus(0.8)).toBe("warning");
    expect(kapsoUsageStatus(0.949)).toBe("warning");
    expect(kapsoUsageStatus(0.95)).toBe("critical");
    expect(kapsoUsageStatus(1.2)).toBe("critical");
  });
});

describe("kapsoSpend", () => {
  it("returns zero rangeUsd for free plan and computes projection from day 2+", () => {
    const result = kapsoSpend({
      plan: { tier: "free" },
      currentMonthMessages: 1650,
      rangeFrom: "2026-12-01",
      rangeTo: "2026-12-31",
      rangeDays: 31,
      todayStr: "2026-12-15",
    });
    expect(result).toEqual({
      tier: "free",
      label: "Free",
      monthlyMessageLimit: 2_000,
      monthlyPriceUsd: 0,
      overagePerMessageUsd: 0,
      currentMonthMessages: 1650,
      usageRatio: 1650 / 2_000,
      status: "warning",
      projectedMonthMessages: Math.round((1650 / 15) * 31),
      overageMessages: 0,
      overageUsd: 0,
      rangeUsd: 0,
    });
  });

  it("suppresses projectedMonthMessages on day 1 of the month", () => {
    const result = kapsoSpend({
      plan: { tier: "pro" },
      currentMonthMessages: 500,
      rangeFrom: "2026-12-01",
      rangeTo: "2026-12-31",
      rangeDays: 31,
      todayStr: "2026-12-01",
    });
    expect(result.projectedMonthMessages).toBeNull();
    expect(result.rangeUsd).toBe(25);
  });

  it("applies exact monthly base fee for a single full calendar month and prorates partial ranges", () => {
    const fullMonth = kapsoSpend({
      plan: { tier: "pro" },
      currentMonthMessages: 105_000,
      rangeFrom: "2026-11-01",
      rangeTo: "2026-11-30",
      rangeDays: 30,
      todayStr: "2026-11-20",
    });
    // 5,000 overage * $0.002 = $10; $25 base + $10 = $35.
    expect(fullMonth.overageMessages).toBe(5_000);
    expect(fullMonth.overageUsd).toBeCloseTo(10, 6);
    expect(fullMonth.rangeUsd).toBeCloseTo(35, 6);
    expect(fullMonth.status).toBe("critical");

    const febLeap = kapsoSpend({
      plan: { tier: "pro" },
      currentMonthMessages: 1_000,
      rangeFrom: "2028-02-01",
      rangeTo: "2028-02-29",
      rangeDays: 29,
      todayStr: "2028-02-10",
    });
    expect(febLeap.rangeUsd).toBe(25);

    const fifteenDays = kapsoSpend({
      plan: { tier: "pro" },
      currentMonthMessages: 105_000,
      rangeFrom: "2026-11-01",
      rangeTo: "2026-11-15",
      rangeDays: 15,
      todayStr: "2026-11-15",
    });
    // Prorated base: $25 * (15/30) = $12.50 + $10 overage = $22.50.
    expect(fifteenDays.rangeUsd).toBeCloseTo(22.5, 6);
  });
});

describe("month-math", () => {
  it("steps backwards across year boundaries with prevMonth and recentMonths", () => {
    expect(prevMonth("2026-01")).toBe("2025-12");
    expect(prevMonth("2026-12")).toBe("2026-11");
    expect(recentMonths("2026-03", 6)).toEqual([
      "2025-10",
      "2025-11",
      "2025-12",
      "2026-01",
      "2026-02",
      "2026-03",
    ]);
    expect(recentMonths("2026-03", 0)).toEqual([]);
  });

  it("computes currentMonthInTz and monthBoundsUtc in America/Montevideo", () => {
    // 2026-12-01T01:30:00Z is 2026-11-30 22:30 in Montevideo (UTC-3).
    expect(
      currentMonthInTz(
        new Date("2026-12-01T01:30:00.000Z"),
        PLATFORM_TIME_ZONE,
      ),
    ).toBe("2026-11");
    const bounds = monthBoundsUtc("2026-12", PLATFORM_TIME_ZONE);
    expect(bounds.start.toISOString()).toBe("2026-12-01T03:00:00.000Z");
    expect(bounds.end.toISOString()).toBe("2027-01-01T03:00:00.000Z");
  });

  it("evaluates isChargeOverdue across statuses, due dates, and missing due dates", () => {
    const now = new Date("2026-12-10T15:00:00.000Z");
    const dueDec5 = billingDueDate("2026-12", 5, PLATFORM_TIME_ZONE);
    const dueDec10 = billingDueDate("2026-12", 10, PLATFORM_TIME_ZONE);
    const dueDec15 = billingDueDate("2026-12", 15, PLATFORM_TIME_ZONE);

    expect(
      isChargeOverdue(
        { status: "pending", month: "2026-12", dueDate: dueDec5 },
        now,
        PLATFORM_TIME_ZONE,
      ),
    ).toBe(true);
    // Due today is not overdue yet.
    expect(
      isChargeOverdue(
        { status: "pending", month: "2026-12", dueDate: dueDec10 },
        now,
        PLATFORM_TIME_ZONE,
      ),
    ).toBe(false);
    expect(
      isChargeOverdue(
        { status: "pending", month: "2026-12", dueDate: dueDec15 },
        now,
        PLATFORM_TIME_ZONE,
      ),
    ).toBe(false);
    // Paid or waived charges are never overdue.
    expect(
      isChargeOverdue(
        { status: "paid", month: "2026-11", dueDate: dueDec5 },
        now,
        PLATFORM_TIME_ZONE,
      ),
    ).toBe(false);
    expect(
      isChargeOverdue(
        { status: "waived", month: "2026-11", dueDate: dueDec5 },
        now,
        PLATFORM_TIME_ZONE,
      ),
    ).toBe(false);
    // Date-only UTC midnight dueDate preserves calendar day without UTC-3 shift.
    expect(
      isChargeOverdue(
        {
          status: "pending",
          month: "2026-12",
          dueDate: new Date("2026-12-10T00:00:00.000Z"),
        },
        now,
        PLATFORM_TIME_ZONE,
      ),
    ).toBe(false);
    // Without dueDate, past months are overdue, current/future months are not.
    expect(
      isChargeOverdue(
        { status: "pending", month: "2026-11", dueDate: null },
        now,
        PLATFORM_TIME_ZONE,
      ),
    ).toBe(true);
    expect(
      isChargeOverdue(
        { status: "pending", month: "2026-12", dueDate: null },
        now,
        PLATFORM_TIME_ZONE,
      ),
    ).toBe(false);

    // Month-end due date on a 31-day month is Dec 31 (never clamped to 28).
    const decEnd = monthEndDueDate("2026-12", PLATFORM_TIME_ZONE);
    expect(
      isChargeOverdue(
        { status: "pending", month: "2026-12", dueDate: decEnd },
        new Date("2026-12-29T15:00:00.000Z"),
        PLATFORM_TIME_ZONE,
      ),
    ).toBe(false);
    expect(
      isChargeOverdue(
        { status: "pending", month: "2026-12", dueDate: decEnd },
        new Date("2026-12-31T23:00:00.000Z"),
        PLATFORM_TIME_ZONE,
      ),
    ).toBe(false);
    expect(
      isChargeOverdue(
        { status: "pending", month: "2026-12", dueDate: decEnd },
        new Date("2027-01-01T15:00:00.000Z"),
        PLATFORM_TIME_ZONE,
      ),
    ).toBe(true);
  });

  it("amortizes monthly, yearly, and one_time costs correctly per month", () => {
    const monthly = {
      frequency: "monthly" as const,
      amountCents: 2500,
      startMonth: "2026-10",
      endMonth: "2026-12",
    };
    expect(monthlyCostCentsForMonth(monthly, "2026-09")).toBe(0);
    expect(monthlyCostCentsForMonth(monthly, "2026-10")).toBe(2500);
    expect(monthlyCostCentsForMonth(monthly, "2026-12")).toBe(2500);
    expect(monthlyCostCentsForMonth(monthly, "2027-01")).toBe(0);

    const yearly = {
      frequency: "yearly" as const,
      amountCents: 10000,
      startMonth: "2026-01",
      endMonth: null,
    };
    expect(monthlyCostCentsForMonth(yearly, "2025-12")).toBe(0);
    expect(monthlyCostCentsForMonth(yearly, "2026-06")).toBe(833);

    const oneTime = {
      frequency: "one_time" as const,
      amountCents: 5000,
      startMonth: "2026-11",
      endMonth: "2026-11",
    };
    expect(monthlyCostCentsForMonth(oneTime, "2026-10")).toBe(0);
    expect(monthlyCostCentsForMonth(oneTime, "2026-11")).toBe(5000);
    expect(monthlyCostCentsForMonth(oneTime, "2026-12")).toBe(0);
  });
});

describe("finance-math", () => {
  it("plans an effectiveFromMonth split preserving history for recurring costs", () => {
    const existing = {
      name: "Supabase Pro",
      category: "infrastructure" as const,
      frequency: "monthly" as const,
      amountCents: 2500,
      startMonth: "2026-08",
      endMonth: null,
      notes: "Original",
    };

    const split = planPlatformCostUpdate(existing, {
      amountCents: 4500,
      effectiveFromMonth: "2026-12",
      notes: "Upgrade",
    });
    expect(split).toEqual({
      mode: "split",
      previousEndMonth: "2026-11",
      newCost: {
        name: "Supabase Pro",
        category: "infrastructure",
        frequency: "monthly",
        amountCents: 4500,
        startMonth: "2026-12",
        endMonth: null,
        notes: "Upgrade",
      },
    });

    // When effectiveFromMonth <= startMonth, updates in place instead of splitting.
    const inPlace = planPlatformCostUpdate(existing, {
      amountCents: 3000,
      effectiveFromMonth: "2026-08",
    });
    expect(inPlace.mode).toBe("update");
    if (inPlace.mode === "update") {
      expect(inPlace.updatedCost.amountCents).toBe(3000);
      expect(inPlace.updatedCost.startMonth).toBe("2026-08");
    }

    // One-time costs never split.
    const oneTime = {
      ...existing,
      frequency: "one_time" as const,
      startMonth: "2026-10",
      endMonth: "2026-10",
    };
    const oneTimeUpdate = planPlatformCostUpdate(oneTime, {
      amountCents: 9900,
      effectiveFromMonth: "2026-12",
    });
    expect(oneTimeUpdate.mode).toBe("update");
  });

  it("rejects inverted endMonth on split or in-place update", () => {
    const existing = {
      name: "Render",
      category: "infrastructure" as const,
      frequency: "monthly" as const,
      amountCents: 1900,
      startMonth: "2026-08",
      endMonth: null,
      notes: null,
    };
    expect(() =>
      planPlatformCostUpdate(existing, {
        effectiveFromMonth: "2026-12",
        endMonth: "2026-11",
      }),
    ).toThrow(/anterior/);
    expect(() =>
      planPlatformCostUpdate(existing, {
        startMonth: "2026-10",
        endMonth: "2026-09",
      }),
    ).toThrow(/anterior/);

    // Splitting a cost that was already closed before effectiveFromMonth throws conflict.
    expect(() =>
      planPlatformCostUpdate(
        { ...existing, endMonth: "2026-11" },
        { effectiveFromMonth: "2026-12", amountCents: 2500 },
      ),
    ).toThrow(/cerrado/);
  });

  it("computes monthsRange and Anthropic rebilling/absorbed eligibility accurately", () => {
    expect(monthsRange("2026-10", "2026-12")).toEqual([
      "2026-10",
      "2026-11",
      "2026-12",
    ]);
    expect(monthsRange("2026-12", "2026-12")).toEqual(["2026-12"]);
    expect(monthsRange("2027-01", "2026-12")).toEqual([]);
    expect(monthsRange("2025-01", "2026-12", 3)).toEqual([
      "2026-10",
      "2026-11",
      "2026-12",
    ]);

    expect(
      isAnthropicRebillingActiveForMonth(
        {
          status: "active",
          billingStartMonth: "2026-12",
          anthropicPaidByPlatform: true,
        },
        "2026-11",
      ),
    ).toBe(false);
    expect(
      isAnthropicRebillingActiveForMonth(
        {
          status: "trial",
          billingStartMonth: "2026-11",
          anthropicPaidByPlatform: true,
        },
        "2026-12",
      ),
    ).toBe(false);
    expect(
      isAnthropicRebillingActiveForMonth(
        {
          status: "active",
          billingStartMonth: "2026-12",
          anthropicPaidByPlatform: true,
        },
        "2026-12",
      ),
    ).toBe(true);
    expect(
      isAnthropicAbsorbedForMonth(
        { billingStartMonth: null, anthropicPaidByPlatform: true },
        "2026-11",
      ),
    ).toBe(true);
    expect(
      isAnthropicAbsorbedForMonth(
        { billingStartMonth: "2026-12", anthropicPaidByPlatform: true },
        "2026-11",
      ),
    ).toBe(false);
  });

  it("computes billing eligibility and summary totals accurately", () => {
    expect(
      isBillingActiveForMonth(
        {
          status: "active",
          monthlyFeeCents: 20000,
          billingStartMonth: "2026-11",
        },
        "2026-10",
      ),
    ).toBe(false);
    expect(
      isBillingActiveForMonth(
        {
          status: "active",
          monthlyFeeCents: 20000,
          billingStartMonth: "2026-11",
        },
        "2026-11",
      ),
    ).toBe(true);
    expect(
      isBillingActiveForMonth(
        { status: "trial", monthlyFeeCents: 20000, billingStartMonth: null },
        "2026-11",
      ),
    ).toBe(false);
    // Active with null billingStartMonth waits until billing starts.
    expect(
      isBillingActiveForMonth(
        { status: "active", monthlyFeeCents: 20000, billingStartMonth: null },
        "2026-11",
      ),
    ).toBe(false);

    // Current-month Kapso overage does not leak into historical ranges.
    const pastMonthKapso = kapsoSpend({
      plan: { tier: "pro" },
      currentMonthMessages: 105_000,
      rangeFrom: "2026-11-01",
      rangeTo: "2026-11-30",
      rangeDays: 30,
      todayStr: "2026-12-17",
    });
    expect(pastMonthKapso.overageUsd).toBe(10);
    expect(pastMonthKapso.rangeUsd).toBe(25);

    const summary = computeBillingSummary(50000, [
      { status: "paid", amountCents: 30000, overdue: false },
      { status: "pending", amountCents: 20000, overdue: true },
      { status: "pending", amountCents: 10000, overdue: false },
      { status: "waived", amountCents: 5000, overdue: false },
    ]);
    expect(summary).toEqual({
      mrrCents: 50000,
      billedCents: 60000,
      collectedCents: 30000,
      pendingCents: 30000,
      overdueCents: 20000,
      overdueCount: 1,
      paidCount: 1,
      pendingCount: 2,
    });
    expect(usdToCents(12.345)).toBe(1235);
  });
});
