import type { AppContext } from "../../context.js";
import type { PlatformCost } from "../../generated/prisma/client.js";
import {
  PLATFORM_TIME_ZONE,
  currentMonthInTz,
  isCostActiveInMonth,
  monthlyCostCentsForMonth,
} from "./month-math.js";
import {
  absorbedCompaniesForMonth,
  loadAbsorbedAnthropicForMonth,
  type AbsorbedAnthropicCompanyRow,
} from "./shared-queries.js";

export type AdminCostItem = PlatformCost & {
  monthlyCents: number;
  monthlyEquivalentCents: number;
  activeInMonth: boolean;
};

export type AdminCostsResponse = {
  month: string;
  summary: {
    fixedCostsCents: number;
    absorbedAnthropicCents: number;
    totalCostsCents: number;
  };
  activeCosts: AdminCostItem[];
  allCosts: AdminCostItem[];
  absorbedAnthropic: AbsorbedAnthropicCompanyRow[];
};

export async function getAdminCosts(
  ctx: AppContext,
  requestedMonth?: string,
): Promise<AdminCostsResponse> {
  const now = ctx.now();
  const month = requestedMonth ?? currentMonthInTz(now, PLATFORM_TIME_ZONE);

  const [costs, companies, monthReimbursements] = await Promise.all([
    ctx.db.platformCost.findMany({
      orderBy: [{ startMonth: "desc" }, { name: "asc" }],
    }),
    ctx.db.company.findMany({
      select: {
        id: true,
        name: true,
        slug: true,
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
      where: { month, kind: "anthropic_reimbursement" },
      select: { companyId: true, kind: true, status: true },
    }),
  ]);

  const absorbedCompanies = absorbedCompaniesForMonth(
    companies,
    month,
    monthReimbursements,
  );

  const { totalCents: absorbedAnthropicCents, rows: absorbedAnthropic } =
    await loadAbsorbedAnthropicForMonth(ctx, month, absorbedCompanies);

  const allCosts: AdminCostItem[] = costs.map((cost) => {
    const monthlyCents = monthlyCostCentsForMonth(cost, month);
    return {
      ...cost,
      monthlyCents,
      monthlyEquivalentCents: monthlyCents,
      activeInMonth: isCostActiveInMonth(cost, month),
    };
  });

  const activeCosts = allCosts
    .filter((cost) => cost.activeInMonth)
    .sort(
      (a, b) =>
        b.monthlyCents - a.monthlyCents || a.name.localeCompare(b.name, "es"),
    );

  const fixedCostsCents = activeCosts.reduce(
    (sum, cost) => sum + cost.monthlyCents,
    0,
  );

  return {
    month,
    summary: {
      fixedCostsCents,
      absorbedAnthropicCents,
      totalCostsCents: fixedCostsCents + absorbedAnthropicCents,
    },
    activeCosts,
    allCosts,
    absorbedAnthropic,
  };
}
