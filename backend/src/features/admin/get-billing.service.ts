import type { AppContext } from "../../context.js";
import type { BillingSummary } from "./finance-math.js";
import {
  PLATFORM_TIME_ZONE,
  currentMonthInTz,
  monthlyCostCentsForMonth,
  recentMonths,
} from "./month-math.js";
import {
  buildMonthBilling,
  loadAbsorbedAnthropicForMonth,
  type AdminChargeDto,
} from "./shared-queries.js";

export type AdminBillingResponse = {
  month: string;
  currentMonth: string;
  summary: BillingSummary;
  charges: AdminChargeDto[];
  monthlyHistory: Array<{
    month: string;
    billedCents: number;
    collectedCents: number;
    pendingCents: number;
    overdueCents: number;
    fixedCostsCents: number;
    absorbedAnthropicCents: number;
    totalCostsCents: number;
    netMarginCents: number;
  }>;
};

export async function getAdminBilling(
  ctx: AppContext,
  requestedMonth?: string,
): Promise<AdminBillingResponse> {
  const now = ctx.now();
  const currentMonth = currentMonthInTz(now, PLATFORM_TIME_ZONE);
  const month = requestedMonth ?? currentMonth;
  const historyMonths = recentMonths(month, 6);

  const [companies, realCharges, allCosts] = await Promise.all([
    ctx.db.company.findMany({
      select: {
        id: true,
        name: true,
        slug: true,
        archivedAt: true,
        billingProfile: {
          select: {
            monthlyFeeCents: true,
            billingDay: true,
            billingStartMonth: true,
            status: true,
            anthropicPaidByPlatform: true,
            notes: true,
            updatedAt: true,
          },
        },
      },
    }),
    ctx.db.clientCharge.findMany({
      where: { month: { in: historyMonths } },
      include: { company: { select: { id: true, name: true, slug: true } } },
    }),
    ctx.db.platformCost.findMany(),
  ]);

  const absorbedCompanies = companies
    .filter((company) => company.billingProfile?.anthropicPaidByPlatform)
    .map((company) => ({
      id: company.id,
      name: company.name,
      slug: company.slug,
    }));

  const absorbedByMonth = await Promise.all(
    historyMonths.map(async (m) => ({
      month: m,
      ...(await loadAbsorbedAnthropicForMonth(ctx, m, absorbedCompanies)),
    })),
  );
  const absorbedCentsMap = new Map(
    absorbedByMonth.map((entry) => [entry.month, entry.totalCents]),
  );
  const absorbedByCompanyByMonth = new Map(
    absorbedByMonth.map((entry) => [
      entry.month,
      new Map(entry.rows.map((row) => [row.companyId, row.cents])),
    ]),
  );

  const byMonth = new Map<string, typeof realCharges>();
  for (const charge of realCharges) {
    const list = byMonth.get(charge.month) ?? [];
    list.push(charge);
    byMonth.set(charge.month, list);
  }

  let selectedCharges: AdminChargeDto[] = [];
  let selectedSummary: BillingSummary = buildMonthBilling(
    month,
    [],
    [],
    now,
  ).summary;

  const monthlyHistory = historyMonths.map((m) => {
    const { charges, summary } = buildMonthBilling(
      m,
      companies,
      byMonth.get(m) ?? [],
      now,
      absorbedByCompanyByMonth.get(m),
    );
    if (m === month) {
      selectedCharges = charges;
      selectedSummary = summary;
    }
    const fixedCostsCents = allCosts.reduce(
      (sum, cost) => sum + monthlyCostCentsForMonth(cost, m),
      0,
    );
    const absorbedAnthropicCents = absorbedCentsMap.get(m) ?? 0;
    const totalCostsCents = fixedCostsCents + absorbedAnthropicCents;
    return {
      month: m,
      billedCents: summary.billedCents,
      collectedCents: summary.collectedCents,
      pendingCents: summary.pendingCents,
      overdueCents: summary.overdueCents,
      fixedCostsCents,
      absorbedAnthropicCents,
      totalCostsCents,
      netMarginCents: summary.collectedCents - totalCostsCents,
    };
  });

  return {
    month,
    currentMonth,
    summary: selectedSummary,
    charges: selectedCharges,
    monthlyHistory,
  };
}
