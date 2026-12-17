import { parseCompanyConfig } from "../../companies/company-config.js";
import {
  kapsoUsageStatus,
  resolveKapsoPlan,
  type KapsoPlanTier,
  type KapsoUsageStatus,
} from "../../companies/kapso-plan.js";
import type { AppContext } from "../../context.js";
import type { ClientBillingStatus } from "../../generated/prisma/client.js";
import {
  isAnthropicRebillingActiveForMonth,
  isBillingActiveForMonth,
} from "./finance-math.js";
import {
  PLATFORM_TIME_ZONE,
  currentMonthInTz,
  isChargeOverdue,
  monthlyCostCentsForMonth,
  monthsRange,
  recentMonths,
} from "./month-math.js";
import {
  absorbedCompaniesForMonth,
  buildMonthBilling,
  integrationFlags,
  loadAbsorbedAnthropicForMonth,
  loadCurrentMonthMessageCountsByCompany,
  synthesizeExpectedAnthropicCharge,
  synthesizeExpectedCharge,
  type AdminChargeDto,
  type MonthPaymentStatus,
} from "./shared-queries.js";

const STALE_KNOWLEDGE_DAYS = 30;
const RECENT_FAILED_WA_DAYS = 7;

export type AdminAlert = {
  kind:
    | "assistant_paused"
    | "integration_error"
    | "kapso_near_limit"
    | "stale_knowledge"
    | "overdue_charge";
  severity: "warning" | "error";
  companyId: string;
  companyName: string;
  message: string;
};

export type AdminMonthlyHistoryPoint = {
  month: string;
  billedCents: number;
  collectedCents: number;
  fixedCostsCents: number;
  absorbedAnthropicCents: number;
  totalCostsCents: number;
  netMarginCents: number;
};

export type AdminCompanyRow = {
  id: string;
  name: string;
  slug: string;
  createdAt: Date;
  archivedAt: Date | null;
  assistantPaused: boolean;
  assistantPausedAt: Date | null;
  assistantPausedByEmail: string | null;
  activeOperators: number;
  totalOperators: number;
  integrations: {
    whatsapp: boolean;
    anthropic: boolean;
    hubspot: boolean;
    knowledgeFiles: number;
  };
  kapso: {
    tier: KapsoPlanTier;
    label: string;
    currentMonthMessages: number;
    monthlyMessageLimit: number;
    usageRatio: number;
    status: KapsoUsageStatus;
  };
  billing: {
    configured: boolean;
    monthlyFeeCents: number;
    status: ClientBillingStatus;
    anthropicPaidByPlatform: boolean;
    monthPaymentStatus: MonthPaymentStatus;
    monthAmountCents: number;
  };
};

export type AdminOverviewResponse = {
  month: string;
  currentMonth: string;
  kpis: {
    activeCompanies: number;
    archivedCompanies: number;
    totalActiveOperators: number;
    mrrCents: number;
    billedCents: number;
    collectedCents: number;
    pendingCents: number;
    overdueCents: number;
    overdueCount: number;
    fixedCostsCents: number;
    absorbedAnthropicCents: number;
    totalCostsCents: number;
    netMarginCents: number;
  };
  alerts: AdminAlert[];
  monthlyHistory: AdminMonthlyHistoryPoint[];
  companies: AdminCompanyRow[];
};

function companyMonthPayment(charges: readonly AdminChargeDto[]): {
  monthPaymentStatus: MonthPaymentStatus;
  monthAmountCents: number;
} {
  if (charges.length === 0) {
    return { monthPaymentStatus: "none", monthAmountCents: 0 };
  }
  const monthAmountCents = charges
    .filter((charge) => charge.status !== "waived")
    .reduce((sum, charge) => sum + charge.amountCents, 0);

  if (charges.some((charge) => charge.status === "pending" && charge.overdue)) {
    return { monthPaymentStatus: "overdue", monthAmountCents };
  }
  if (charges.some((charge) => charge.status === "pending")) {
    return { monthPaymentStatus: "pending", monthAmountCents };
  }
  if (charges.some((charge) => charge.status === "paid")) {
    return { monthPaymentStatus: "paid", monthAmountCents };
  }
  return { monthPaymentStatus: "waived", monthAmountCents };
}

export async function getAdminOverview(
  ctx: AppContext,
  requestedMonth?: string,
): Promise<AdminOverviewResponse> {
  const now = ctx.now();
  const currentMonth = currentMonthInTz(now, PLATFORM_TIME_ZONE);
  const month = requestedMonth ?? currentMonth;
  const historyMonths = recentMonths(month, 6);
  const alertWindowMonths = recentMonths(currentMonth, 12);
  const recentFailedSince = new Date(
    now.getTime() - RECENT_FAILED_WA_DAYS * 86_400_000,
  );

  const [
    companies,
    operatorCounts,
    activeOperatorCounts,
    knowledgeAgg,
    hubspotErrors,
    failedWhatsappCounts,
    historyCharges,
    persistedAlertCharges,
    allPendingCharges,
    allCosts,
  ] = await Promise.all([
    ctx.db.company.findMany({
      select: {
        id: true,
        name: true,
        slug: true,
        config: true,
        encryptedSecrets: true,
        whatsappPhoneNumberId: true,
        hubspotEnabled: true,
        assistantPaused: true,
        assistantPausedAt: true,
        assistantPausedByEmail: true,
        archivedAt: true,
        createdAt: true,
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
    ctx.db.operator.groupBy({
      by: ["companyId"],
      _count: { _all: true },
    }),
    ctx.db.operator.groupBy({
      by: ["companyId"],
      where: { archivedAt: null },
      _count: { _all: true },
    }),
    ctx.db.knowledgeFile.groupBy({
      by: ["companyId"],
      _count: { _all: true },
      _max: { updatedAt: true },
    }),
    ctx.db.thread.groupBy({
      by: ["companyId"],
      where: {
        crmPendingAction: { not: null },
        crmLastError: { not: null },
      },
      _count: { _all: true },
    }),
    ctx.db.message.groupBy({
      by: ["companyId"],
      where: {
        direction: "outbound",
        status: "failed",
        imported: false,
        sentAt: { gte: recentFailedSince },
      },
      _count: { _all: true },
    }),
    ctx.db.clientCharge.findMany({
      where: { month: { in: historyMonths } },
      include: { company: { select: { id: true, name: true, slug: true } } },
    }),
    ctx.db.clientCharge.findMany({
      where: {
        month: { in: alertWindowMonths },
        kind: { in: ["subscription", "anthropic_reimbursement"] },
      },
      select: { companyId: true, month: true, kind: true },
    }),
    ctx.db.clientCharge.findMany({
      where: { status: "pending" },
      select: {
        companyId: true,
        month: true,
        kind: true,
        status: true,
        amountCents: true,
        dueDate: true,
      },
    }),
    ctx.db.platformCost.findMany(),
  ]);

  const parsedConfigs = new Map(
    companies.map((company) => [
      company.id,
      parseCompanyConfig(company.config, company.name),
    ]),
  );

  const chargesByMonth = new Map<string, typeof historyCharges>();
  for (const charge of historyCharges) {
    const list = chargesByMonth.get(charge.month) ?? [];
    list.push(charge);
    chargesByMonth.set(charge.month, list);
  }

  const persistedAlertKeys = new Set(
    persistedAlertCharges.map((c) => `${c.companyId}:${c.month}:${c.kind}`),
  );
  const historyMonthSet = new Set(historyMonths);

  // Collect any months outside `historyMonths` that need Anthropic usage for overdue reimbursement alerts.
  const extraAlertAnthropicByMonth = new Map<
    string,
    Array<{ id: string; name: string; slug: string }>
  >();
  for (const company of companies) {
    if (company.archivedAt !== null) continue;
    const profile = company.billingProfile;
    if (!profile?.anthropicPaidByPlatform || profile.status !== "active") {
      continue;
    }
    if (
      !profile.billingStartMonth ||
      profile.billingStartMonth > currentMonth
    ) {
      continue;
    }
    for (const m of monthsRange(profile.billingStartMonth, currentMonth, 12)) {
      if (historyMonthSet.has(m)) continue;
      if (
        persistedAlertKeys.has(`${company.id}:${m}:anthropic_reimbursement`)
      ) {
        continue;
      }
      const list = extraAlertAnthropicByMonth.get(m) ?? [];
      list.push({ id: company.id, name: company.name, slug: company.slug });
      extraAlertAnthropicByMonth.set(m, list);
    }
  }

  const [currentMonthMsgCounts, absorbedByMonth, extraAlertAnthropicEntries] =
    await Promise.all([
      loadCurrentMonthMessageCountsByCompany(
        ctx,
        companies.map((company) => ({
          id: company.id,
          timezone:
            parsedConfigs.get(company.id)?.timezone ?? PLATFORM_TIME_ZONE,
        })),
        now,
      ),
      Promise.all(
        historyMonths.map(async (m) => ({
          month: m,
          ...(await loadAbsorbedAnthropicForMonth(
            ctx,
            m,
            absorbedCompaniesForMonth(
              companies,
              m,
              chargesByMonth.get(m) ?? [],
            ),
          )),
        })),
      ),
      Promise.all(
        [...extraAlertAnthropicByMonth.entries()].map(
          async ([m, list]) =>
            [m, await loadAbsorbedAnthropicForMonth(ctx, m, list)] as const,
        ),
      ),
    ]);

  const absorbedCentsMap = new Map(
    absorbedByMonth.map((entry) => [entry.month, entry.totalCents]),
  );
  const absorbedByCompanyByMonth = new Map(
    absorbedByMonth.map((entry) => [
      entry.month,
      new Map(entry.rows.map((row) => [row.companyId, row.cents])),
    ]),
  );
  for (const [m, data] of extraAlertAnthropicEntries) {
    absorbedByCompanyByMonth.set(
      m,
      new Map(data.rows.map((row) => [row.companyId, row.cents])),
    );
  }
  const totalOpMap = new Map(
    operatorCounts.map((row) => [row.companyId, row._count._all]),
  );
  const activeOpMap = new Map(
    activeOperatorCounts.map((row) => [row.companyId, row._count._all]),
  );
  const knowledgeMap = new Map(
    knowledgeAgg.map((row) => [
      row.companyId,
      { files: row._count._all, lastUploadAt: row._max.updatedAt },
    ]),
  );
  const hubspotErrorMap = new Map(
    hubspotErrors.map((row) => [row.companyId, row._count._all]),
  );
  const failedWaMap = new Map(
    failedWhatsappCounts.map((row) => [row.companyId, row._count._all]),
  );

  let selectedMonthCharges: AdminChargeDto[] = [];
  let selectedMonthBillingSummary = buildMonthBilling(
    month,
    [],
    [],
    now,
  ).summary;

  const monthlyHistory: AdminMonthlyHistoryPoint[] = historyMonths.map((m) => {
    const { charges, summary } = buildMonthBilling(
      m,
      companies,
      chargesByMonth.get(m) ?? [],
      now,
      absorbedByCompanyByMonth.get(m),
    );
    const fixedCostsCents = allCosts.reduce(
      (sum, cost) => sum + monthlyCostCentsForMonth(cost, m),
      0,
    );
    const absorbedAnthropicCents = absorbedCentsMap.get(m) ?? 0;
    const totalCostsCents = fixedCostsCents + absorbedAnthropicCents;
    const netMarginCents = summary.collectedCents - totalCostsCents;

    if (m === month) {
      selectedMonthCharges = charges;
      selectedMonthBillingSummary = summary;
    }

    return {
      month: m,
      billedCents: summary.billedCents,
      collectedCents: summary.collectedCents,
      fixedCostsCents,
      absorbedAnthropicCents,
      totalCostsCents,
      netMarginCents,
    };
  });

  const selectedChargesByCompany = new Map<string, AdminChargeDto[]>();
  for (const charge of selectedMonthCharges) {
    const list = selectedChargesByCompany.get(charge.companyId) ?? [];
    list.push(charge);
    selectedChargesByCompany.set(charge.companyId, list);
  }

  // Track all overdue charges per company across all months (including unpaid expected charges).
  const overdueByCompany = new Map<string, { count: number; cents: number }>();
  for (const charge of allPendingCharges) {
    if (isChargeOverdue(charge, now, PLATFORM_TIME_ZONE)) {
      const entry = overdueByCompany.get(charge.companyId) ?? {
        count: 0,
        cents: 0,
      };
      entry.count += 1;
      entry.cents += charge.amountCents;
      overdueByCompany.set(charge.companyId, entry);
    }
  }

  const alerts: AdminAlert[] = [];
  let activeCompanies = 0;
  let archivedCompanies = 0;
  let totalActiveOperators = 0;

  const companyRows: AdminCompanyRow[] = companies.map((company) => {
    const isArchived = company.archivedAt !== null;
    const activeOps = activeOpMap.get(company.id) ?? 0;
    const totalOps = totalOpMap.get(company.id) ?? 0;
    if (isArchived) {
      archivedCompanies += 1;
    } else {
      activeCompanies += 1;
      totalActiveOperators += activeOps;
    }

    const config = parsedConfigs.get(company.id)!;
    const plan = resolveKapsoPlan(config.whatsapp.kapsoPlan);
    const currentMonthMessages = currentMonthMsgCounts.get(company.id) ?? 0;
    const usageRatio =
      plan.monthlyMessageLimit > 0
        ? currentMonthMessages / plan.monthlyMessageLimit
        : 0;
    const kapsoStatus = kapsoUsageStatus(usageRatio);

    const flags = integrationFlags(company, ctx.encryptionKey);
    const knowledge = knowledgeMap.get(company.id) ?? {
      files: 0,
      lastUploadAt: null,
    };

    const profile = company.billingProfile;
    const payment = companyMonthPayment(
      selectedChargesByCompany.get(company.id) ?? [],
    );

    if (!isArchived) {
      if (company.assistantPaused) {
        alerts.push({
          kind: "assistant_paused",
          severity: "warning",
          companyId: company.id,
          companyName: company.name,
          message: company.assistantPausedByEmail
            ? `El asistente está pausado (por ${company.assistantPausedByEmail}).`
            : "El asistente está pausado.",
        });
      }

      const hsErrors =
        company.hubspotEnabled === true
          ? (hubspotErrorMap.get(company.id) ?? 0)
          : 0;
      const waErrors = failedWaMap.get(company.id) ?? 0;
      if (hsErrors > 0 || waErrors > 0) {
        const parts: string[] = [];
        if (hsErrors > 0) {
          parts.push(
            hsErrors === 1
              ? "1 error de sincronización con HubSpot"
              : `${hsErrors} errores de sincronización con HubSpot`,
          );
        }
        if (waErrors > 0) {
          parts.push(
            waErrors === 1
              ? "1 mensaje fallido de WhatsApp en los últimos 7 días"
              : `${waErrors} mensajes fallidos de WhatsApp en los últimos 7 días`,
          );
        }
        alerts.push({
          kind: "integration_error",
          severity: "error",
          companyId: company.id,
          companyName: company.name,
          message: `${parts.join(" y ")}.`,
        });
      }

      if (kapsoStatus === "warning" || kapsoStatus === "critical") {
        const pct = Math.round(usageRatio * 100);
        alerts.push({
          kind: "kapso_near_limit",
          severity: kapsoStatus === "critical" ? "error" : "warning",
          companyId: company.id,
          companyName: company.name,
          message: `Uso de Kapso al ${pct}% (${currentMonthMessages} de ${plan.monthlyMessageLimit} mensajes este mes).`,
        });
      }

      if (knowledge.files > 0 && knowledge.lastUploadAt) {
        const daysOld = Math.floor(
          (now.getTime() - knowledge.lastUploadAt.getTime()) / 86_400_000,
        );
        if (daysOld > STALE_KNOWLEDGE_DAYS) {
          alerts.push({
            kind: "stale_knowledge",
            severity: "warning",
            companyId: company.id,
            companyName: company.name,
            message: `Conocimiento sin actualizar hace ${daysOld} días.`,
          });
        }
      }

      // Check synthesized expected subscriptions & Anthropic reimbursements across unpaid months up to currentMonth.
      if (
        profile &&
        profile.status === "active" &&
        profile.billingStartMonth &&
        profile.billingStartMonth <= currentMonth
      ) {
        const candidateMonths = monthsRange(
          profile.billingStartMonth,
          currentMonth,
          12,
        );
        for (const m of candidateMonths) {
          if (
            isBillingActiveForMonth(profile, m) &&
            !persistedAlertKeys.has(`${company.id}:${m}:subscription`)
          ) {
            const expected = synthesizeExpectedCharge(company, profile, m, now);
            if (expected.overdue) {
              const entry = overdueByCompany.get(company.id) ?? {
                count: 0,
                cents: 0,
              };
              entry.count += 1;
              entry.cents += expected.amountCents;
              overdueByCompany.set(company.id, entry);
            }
          }
          if (
            isAnthropicRebillingActiveForMonth(profile, m) &&
            !persistedAlertKeys.has(
              `${company.id}:${m}:anthropic_reimbursement`,
            )
          ) {
            const anthropicCents =
              absorbedByCompanyByMonth.get(m)?.get(company.id) ?? 0;
            if (anthropicCents > 0) {
              const expected = synthesizeExpectedAnthropicCharge(
                company,
                anthropicCents,
                m,
                now,
              );
              if (expected.overdue) {
                const entry = overdueByCompany.get(company.id) ?? {
                  count: 0,
                  cents: 0,
                };
                entry.count += 1;
                entry.cents += expected.amountCents;
                overdueByCompany.set(company.id, entry);
              }
            }
          }
        }
      }

      const overdue = overdueByCompany.get(company.id);
      if (overdue && overdue.count > 0) {
        alerts.push({
          kind: "overdue_charge",
          severity: "error",
          companyId: company.id,
          companyName: company.name,
          message: `${overdue.count === 1 ? "1 cobro vencido" : `${overdue.count} cobros vencidos`} por US$ ${(overdue.cents / 100).toFixed(2)}.`,
        });
      }
    }

    return {
      id: company.id,
      name: company.name,
      slug: company.slug,
      createdAt: company.createdAt,
      archivedAt: company.archivedAt,
      assistantPaused: company.assistantPaused,
      assistantPausedAt: company.assistantPausedAt,
      assistantPausedByEmail: company.assistantPausedByEmail,
      activeOperators: activeOps,
      totalOperators: totalOps,
      integrations: {
        whatsapp: flags.whatsapp,
        anthropic: flags.anthropic,
        hubspot: flags.hubspot,
        knowledgeFiles: knowledge.files,
      },
      kapso: {
        tier: plan.tier,
        label: plan.label,
        currentMonthMessages,
        monthlyMessageLimit: plan.monthlyMessageLimit,
        usageRatio,
        status: kapsoStatus,
      },
      billing: {
        configured: profile !== null,
        monthlyFeeCents: profile?.monthlyFeeCents ?? 0,
        status: profile?.status ?? "active",
        anthropicPaidByPlatform: profile?.anthropicPaidByPlatform ?? false,
        monthPaymentStatus: payment.monthPaymentStatus,
        monthAmountCents: payment.monthAmountCents,
      },
    };
  });

  companyRows.sort((a, b) => {
    const aArchived = a.archivedAt !== null ? 1 : 0;
    const bArchived = b.archivedAt !== null ? 1 : 0;
    if (aArchived !== bArchived) return aArchived - bArchived;
    return a.name.localeCompare(b.name, "es");
  });

  alerts.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === "error" ? -1 : 1;
    return a.companyName.localeCompare(b.companyName, "es");
  });

  const selectedHistoryPoint = monthlyHistory[monthlyHistory.length - 1]!;

  return {
    month,
    currentMonth,
    kpis: {
      activeCompanies,
      archivedCompanies,
      totalActiveOperators,
      mrrCents: selectedMonthBillingSummary.mrrCents,
      billedCents: selectedMonthBillingSummary.billedCents,
      collectedCents: selectedMonthBillingSummary.collectedCents,
      pendingCents: selectedMonthBillingSummary.pendingCents,
      overdueCents: selectedMonthBillingSummary.overdueCents,
      overdueCount: selectedMonthBillingSummary.overdueCount,
      fixedCostsCents: selectedHistoryPoint.fixedCostsCents,
      absorbedAnthropicCents: selectedHistoryPoint.absorbedAnthropicCents,
      totalCostsCents: selectedHistoryPoint.totalCostsCents,
      netMarginCents: selectedHistoryPoint.netMarginCents,
    },
    alerts,
    monthlyHistory,
    companies: companyRows,
  };
}
