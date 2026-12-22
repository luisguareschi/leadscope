import { parseCompanyConfig } from "../../companies/company-config.js";
import type { KapsoPlan } from "../../companies/kapso-plan.js";
import type { AppContext } from "../../context.js";
import type {
  ClientBillingStatus,
  Prisma,
} from "../../generated/prisma/client.js";
import { notFound } from "../../lib/http-error.js";
import {
  anthropicSpend,
  kapsoSpend,
  roundUsd,
  type KapsoSpendMetrics,
  type ModelUsage,
} from "../metrics/pricing.js";
import { localParts } from "../metrics/time-zone.js";
import {
  isAnthropicRebillingActiveForMonth,
  isBillingActiveForMonth,
} from "./finance-math.js";
import {
  CLIENT_INVOICE_INCLUDE,
  toClientInvoiceDto,
  type ClientInvoiceDto,
} from "./invoice-dto.js";
import {
  PLATFORM_TIME_ZONE,
  currentMonthInTz,
  daysInMonth,
  monthBoundsUtc,
  monthsRange,
} from "./month-math.js";
import {
  ADMIN_CHARGE_INCLUDE,
  integrationFlags,
  loadAbsorbedAnthropicForMonth,
  synthesizeExpectedAnthropicCharge,
  synthesizeExpectedCharge,
  toRealChargeDto,
  type AdminChargeDto,
} from "./shared-queries.js";

export type AdminCompanyDetail = {
  company: {
    id: string;
    name: string;
    slug: string;
    createdAt: Date;
    archivedAt: Date | null;
    assistantPaused: boolean;
    assistantPausedAt: Date | null;
    assistantPausedByEmail: string | null;
    whatsappPhoneNumberId: string | null;
    hubspotEnabled: boolean;
  };
  integrations: {
    whatsapp: boolean;
    anthropic: boolean;
    hubspot: boolean;
    formLead: boolean;
    knowledgeFiles: number;
    lastKnowledgeUploadAt: Date | null;
  };
  kapsoPlan: KapsoPlan;
  kapsoUsage: KapsoSpendMetrics;
  billingProfile: {
    configured: boolean;
    monthlyFeeCents: number;
    billingDay: number;
    billingStartMonth: string | null;
    status: ClientBillingStatus;
    anthropicPaidByPlatform: boolean;
    notes: string;
    updatedAt: Date | null;
  };
  charges: AdminChargeDto[];
  invoices: ClientInvoiceDto[];
  quickStats: {
    leadsLast30d: number;
    unassignedToContact: number;
    needsHuman: number;
    anthropicUsdLast30d: number | null;
    anthropicUsdCurrentMonth: number | null;
  };
  recentAudit: Array<{
    id: string;
    companyId: string | null;
    companySlug: string;
    adminEmail: string;
    action: string;
    status: number | null;
    createdAt: Date;
  }>;
};

type LlmGroupRow = {
  model: string;
  _count: { _all: number };
  _sum: {
    inputTokens: number | null;
    outputTokens: number | null;
    cacheReadTokens: number | null;
    cacheWriteTokens: number | null;
  };
};

function toModelUsage(rows: LlmGroupRow[]): ModelUsage[] {
  return rows.map((row) => ({
    model: row.model,
    calls: row._count._all,
    inputTokens: row._sum.inputTokens ?? 0,
    outputTokens: row._sum.outputTokens ?? 0,
    cacheReadTokens: row._sum.cacheReadTokens ?? 0,
    cacheWriteTokens: row._sum.cacheWriteTokens ?? 0,
  }));
}

export async function getAdminCompanyDetail(
  ctx: AppContext,
  companyId: string,
): Promise<AdminCompanyDetail> {
  const company = await ctx.db.company.findUnique({
    where: { id: companyId },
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
  });
  if (!company) throw notFound("Empresa no encontrada");

  const now = ctx.now();
  const config = parseCompanyConfig(company.config, company.name);
  const timeZone = config.timezone;
  const todayStr = localParts(now, timeZone).dateStr;
  const companyCurrentMonth = todayStr.slice(0, 7);
  const billingCurrentMonth = currentMonthInTz(now, PLATFORM_TIME_ZONE);
  const { start: companyMonthStart, end: companyMonthEnd } = monthBoundsUtc(
    companyCurrentMonth,
    timeZone,
  );
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 86_400_000);
  const notFailed = {
    OR: [{ status: null }, { status: { not: "failed" } }],
  } satisfies Prisma.MessageWhereInput;

  const llmSelect = {
    _count: { _all: true },
    _sum: {
      inputTokens: true,
      outputTokens: true,
      cacheReadTokens: true,
      cacheWriteTokens: true,
    },
  } as const;

  const [
    knowledgeCount,
    knowledgeLatest,
    currentMonthMessages,
    realCharges,
    invoices,
    leadsLast30d,
    unassignedToContact,
    needsHuman,
    llmLast30d,
    llmCurrentMonth,
    recentAudit,
  ] = await Promise.all([
    ctx.db.knowledgeFile.count({ where: { companyId } }),
    ctx.db.knowledgeFile.aggregate({
      where: { companyId },
      _max: { updatedAt: true },
    }),
    ctx.db.message.count({
      where: {
        AND: [
          {
            companyId,
            sentAt: { gte: companyMonthStart, lt: companyMonthEnd },
            imported: false,
          },
          notFailed,
        ],
      },
    }),
    ctx.db.clientCharge.findMany({
      where: { companyId },
      orderBy: [{ month: "desc" }, { createdAt: "desc" }],
      include: ADMIN_CHARGE_INCLUDE,
    }),
    ctx.db.clientInvoice.findMany({
      where: { companyId },
      orderBy: [{ issueDate: "desc" }, { createdAt: "desc" }],
      include: CLIENT_INVOICE_INCLUDE,
    }),
    ctx.db.thread.count({
      where: {
        companyId,
        createdAt: { gte: thirtyDaysAgo },
        NOT: { source: "whatsapp", lastInboundAt: null },
      },
    }),
    ctx.db.thread.count({
      where: { companyId, stage: "to_contact", assignedToId: null },
    }),
    ctx.db.thread.count({
      where: { companyId, needsHuman: true },
    }),
    ctx.db.llmUsage.groupBy({
      by: ["model"],
      where: { companyId, createdAt: { gte: thirtyDaysAgo } },
      ...llmSelect,
    }),
    ctx.db.llmUsage.groupBy({
      by: ["model"],
      where: {
        companyId,
        createdAt: { gte: companyMonthStart, lt: companyMonthEnd },
      },
      ...llmSelect,
    }),
    ctx.db.adminAuditEntry.findMany({
      where: { companyId },
      orderBy: { createdAt: "desc" },
      take: 25,
      select: {
        id: true,
        companyId: true,
        companySlug: true,
        adminEmail: true,
        action: true,
        status: true,
        createdAt: true,
      },
    }),
  ]);

  const monthDays = daysInMonth(companyCurrentMonth);
  const kapsoUsage = kapsoSpend({
    plan: config.whatsapp.kapsoPlan,
    currentMonthMessages,
    rangeFrom: `${companyCurrentMonth}-01`,
    rangeTo: `${companyCurrentMonth}-${String(monthDays).padStart(2, "0")}`,
    rangeDays: monthDays,
    todayStr,
  });

  const flags = integrationFlags(company, ctx.encryptionKey);
  const profile = company.billingProfile;

  const spend30d = anthropicSpend(toModelUsage(llmLast30d));
  const spendMonth = anthropicSpend(toModelUsage(llmCurrentMonth));

  const chargeDtos: AdminChargeDto[] = realCharges.map((charge) =>
    toRealChargeDto(charge, now),
  );
  if (
    company.archivedAt === null &&
    profile &&
    profile.status === "active" &&
    profile.billingStartMonth &&
    profile.billingStartMonth <= billingCurrentMonth
  ) {
    const persistedSubMonths = new Set(
      realCharges
        .filter((charge) => charge.kind === "subscription")
        .map((charge) => charge.month),
    );
    const persistedAnthropicMonths = new Set(
      realCharges
        .filter((charge) => charge.kind === "anthropic_reimbursement")
        .map((charge) => charge.month),
    );
    const candidateMonths = monthsRange(
      profile.billingStartMonth,
      billingCurrentMonth,
      12,
    );

    const missingAnthropicMonths = candidateMonths.filter(
      (m) =>
        isAnthropicRebillingActiveForMonth(profile, m) &&
        !persistedAnthropicMonths.has(m),
    );
    const anthropicByMonth = new Map(
      await Promise.all(
        missingAnthropicMonths.map(
          async (m) =>
            [
              m,
              (await loadAbsorbedAnthropicForMonth(ctx, m, [company]))
                .totalCents,
            ] as const,
        ),
      ),
    );

    for (const m of candidateMonths) {
      if (isBillingActiveForMonth(profile, m) && !persistedSubMonths.has(m)) {
        chargeDtos.push(synthesizeExpectedCharge(company, profile, m, now));
      }
      const anthropicCents = anthropicByMonth.get(m) ?? 0;
      if (anthropicCents > 0) {
        chargeDtos.push(
          synthesizeExpectedAnthropicCharge(company, anthropicCents, m, now),
        );
      }
    }

    const kindRank: Record<AdminChargeDto["kind"], number> = {
      subscription: 0,
      anthropic_reimbursement: 1,
      one_time: 2,
    };
    chargeDtos.sort((a, b) => {
      if (a.month !== b.month) return b.month.localeCompare(a.month);
      if (a.kind !== b.kind) return kindRank[a.kind] - kindRank[b.kind];
      const aTime = a.createdAt ? a.createdAt.getTime() : 0;
      const bTime = b.createdAt ? b.createdAt.getTime() : 0;
      return bTime - aTime;
    });
  }

  return {
    company: {
      id: company.id,
      name: company.name,
      slug: company.slug,
      createdAt: company.createdAt,
      archivedAt: company.archivedAt,
      assistantPaused: company.assistantPaused,
      assistantPausedAt: company.assistantPausedAt,
      assistantPausedByEmail: company.assistantPausedByEmail,
      whatsappPhoneNumberId: company.whatsappPhoneNumberId,
      hubspotEnabled: company.hubspotEnabled === true,
    },
    integrations: {
      whatsapp: flags.whatsapp,
      anthropic: flags.anthropic,
      hubspot: flags.hubspot,
      formLead: flags.formLead,
      knowledgeFiles: knowledgeCount,
      lastKnowledgeUploadAt: knowledgeLatest._max.updatedAt,
    },
    kapsoPlan: config.whatsapp.kapsoPlan,
    kapsoUsage,
    billingProfile: profile
      ? {
          configured: true,
          monthlyFeeCents: profile.monthlyFeeCents,
          billingDay: profile.billingDay,
          billingStartMonth: profile.billingStartMonth,
          status: profile.status,
          anthropicPaidByPlatform: profile.anthropicPaidByPlatform,
          notes: profile.notes ?? "",
          updatedAt: profile.updatedAt,
        }
      : {
          configured: false,
          monthlyFeeCents: 0,
          billingDay: 1,
          billingStartMonth: null,
          status: "active",
          anthropicPaidByPlatform: false,
          notes: "",
          updatedAt: null,
        },
    charges: chargeDtos,
    invoices: invoices.map(toClientInvoiceDto),
    quickStats: {
      leadsLast30d,
      unassignedToContact,
      needsHuman,
      anthropicUsdLast30d:
        spend30d.usd !== null ? roundUsd(spend30d.usd) : null,
      anthropicUsdCurrentMonth:
        spendMonth.usd !== null ? roundUsd(spendMonth.usd) : null,
    },
    recentAudit,
  };
}
