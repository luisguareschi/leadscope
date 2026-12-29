import {
  decryptSecrets,
  type CompanySecrets,
} from "../../companies/company-secrets.js";
import type { AppContext } from "../../context.js";
import type {
  ClientBillingStatus,
  ClientChargeKind,
  ClientChargeStatus,
  ClientInvoiceStatus,
  Prisma,
} from "../../generated/prisma/client.js";
import { anthropicUsd, roundUsd } from "../metrics/pricing.js";
import {
  computeBillingSummary,
  isAnthropicAbsorbedForMonth,
  isAnthropicRebillingActiveForMonth,
  isBillingActiveForMonth,
  usdToCents,
  type BillingSummary,
} from "./finance-math.js";
import {
  PLATFORM_TIME_ZONE,
  billingDueDate,
  currentMonthInTz,
  isChargeOverdue,
  monthBoundsUtc,
  monthEndDueDate,
  monthsRange,
} from "./month-math.js";

export type MonthPaymentStatus =
  "paid" | "pending" | "overdue" | "waived" | "none";

export type AdminChargeInvoiceRef = {
  id: string;
  number: string;
  status: ClientInvoiceStatus;
};

export const ADMIN_CHARGE_INCLUDE = {
  company: { select: { id: true, name: true, slug: true } },
  invoice: { select: { id: true, number: true, status: true } },
} as const;

export type AdminChargeDto = {
  id: string | null;
  expected: boolean;
  synthetic: boolean;
  companyId: string;
  companyName: string;
  companySlug: string;
  month: string;
  kind: ClientChargeKind;
  description: string;
  amountCents: number;
  status: ClientChargeStatus;
  overdue: boolean;
  effectiveStatus: MonthPaymentStatus;
  dueDate: Date | null;
  paidAt: Date | null;
  paymentMethod: string | null;
  notes: string | null;
  invoice: AdminChargeInvoiceRef | null;
  createdAt: Date | null;
  updatedAt: Date | null;
};

export type RealChargeWithCompany = {
  id: string;
  companyId: string;
  month: string;
  kind: ClientChargeKind;
  description: string;
  amountCents: number;
  status: ClientChargeStatus;
  dueDate: Date | null;
  paidAt: Date | null;
  paymentMethod: string | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
  company: {
    id: string;
    name: string;
    slug: string;
  };
  invoice: AdminChargeInvoiceRef | null;
};

export type BillingCompanyInfo = {
  id: string;
  name: string;
  slug: string;
  archivedAt: Date | null;
  billingProfile: {
    monthlyFeeCents: number;
    billingDay: number;
    billingStartMonth: string | null;
    status: ClientBillingStatus;
    anthropicPaidByPlatform: boolean;
    notes: string | null;
    updatedAt: Date;
  } | null;
};

export function safeDecryptSecrets(
  payload: string | null,
  key: Buffer,
): CompanySecrets {
  if (!payload) return {};
  try {
    return decryptSecrets(payload, key);
  } catch {
    return {};
  }
}

export function integrationFlags(
  company: {
    encryptedSecrets: string | null;
    whatsappPhoneNumberId: string | null;
    hubspotEnabled: boolean | null;
  },
  key: Buffer,
) {
  const secrets = safeDecryptSecrets(company.encryptedSecrets, key);
  return {
    whatsapp: Boolean(company.whatsappPhoneNumberId && secrets.kapsoApiKey),
    anthropic: Boolean(secrets.anthropicApiKey),
    hubspot:
      company.hubspotEnabled === true && Boolean(secrets.hubspotAccessToken),
    formLead: Boolean(secrets.formLeadSecret),
  };
}

export function toRealChargeDto(
  charge: RealChargeWithCompany,
  now: Date,
): AdminChargeDto {
  const overdue = isChargeOverdue(charge, now, PLATFORM_TIME_ZONE);
  const effectiveStatus: MonthPaymentStatus = overdue
    ? "overdue"
    : charge.status;
  return {
    id: charge.id,
    expected: false,
    synthetic: false,
    companyId: charge.companyId,
    companyName: charge.company.name,
    companySlug: charge.company.slug,
    month: charge.month,
    kind: charge.kind,
    description: charge.description,
    amountCents: charge.amountCents,
    status: charge.status,
    overdue,
    effectiveStatus,
    dueDate: charge.dueDate,
    paidAt: charge.paidAt,
    paymentMethod: charge.paymentMethod,
    notes: charge.notes,
    invoice: charge.invoice
      ? {
          id: charge.invoice.id,
          number: charge.invoice.number,
          status: charge.invoice.status,
        }
      : null,
    createdAt: charge.createdAt,
    updatedAt: charge.updatedAt,
  };
}

export function synthesizeExpectedCharge(
  company: { id: string; name: string; slug: string },
  profile: { monthlyFeeCents: number; billingDay: number },
  month: string,
  now: Date,
): AdminChargeDto {
  const dueDate = billingDueDate(month, profile.billingDay, PLATFORM_TIME_ZONE);
  const overdue = isChargeOverdue(
    { status: "pending", month, dueDate },
    now,
    PLATFORM_TIME_ZONE,
  );
  return {
    id: null,
    expected: true,
    synthetic: true,
    companyId: company.id,
    companyName: company.name,
    companySlug: company.slug,
    month,
    kind: "subscription",
    description: "Abono mensual",
    amountCents: profile.monthlyFeeCents,
    status: "pending",
    overdue,
    effectiveStatus: overdue ? "overdue" : "pending",
    dueDate,
    paidAt: null,
    paymentMethod: null,
    notes: null,
    invoice: null,
    createdAt: null,
    updatedAt: null,
  };
}

export function synthesizeExpectedAnthropicCharge(
  company: { id: string; name: string; slug: string },
  amountCents: number,
  month: string,
  now: Date,
): AdminChargeDto {
  const dueDate = monthEndDueDate(month, PLATFORM_TIME_ZONE);
  const overdue = isChargeOverdue(
    { status: "pending", month, dueDate },
    now,
    PLATFORM_TIME_ZONE,
  );
  return {
    id: null,
    expected: true,
    synthetic: true,
    companyId: company.id,
    companyName: company.name,
    companySlug: company.slug,
    month,
    kind: "anthropic_reimbursement",
    description: "Consumo Anthropic",
    amountCents,
    status: "pending",
    overdue,
    effectiveStatus: overdue ? "overdue" : "pending",
    dueDate,
    paidAt: null,
    paymentMethod: null,
    notes: null,
    invoice: null,
    createdAt: null,
    updatedAt: null,
  };
}

function chargeSortBucket(charge: AdminChargeDto): number {
  if (charge.status === "pending" && charge.overdue) return 0;
  if (charge.status === "pending") return 1;
  if (charge.status === "paid") return 2;
  return 3;
}

const KIND_ORDER: Record<ClientChargeKind, number> = {
  subscription: 0,
  anthropic_reimbursement: 1,
  one_time: 2,
};

export function sortAdminCharges(charges: AdminChargeDto[]): AdminChargeDto[] {
  return [...charges].sort((a, b) => {
    const bucketDiff = chargeSortBucket(a) - chargeSortBucket(b);
    if (bucketDiff !== 0) return bucketDiff;
    const nameDiff = a.companyName.localeCompare(b.companyName, "es");
    if (nameDiff !== 0) return nameDiff;
    if (a.kind !== b.kind) return KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
    return (a.id ?? "").localeCompare(b.id ?? "");
  });
}

/**
 * Builds the combined real + synthesized expected charges and summary for a single `month`,
 * given the pre-fetched companies, real charges, and optional platform-managed Anthropic spend.
 */
export function buildMonthBilling(
  month: string,
  companies: readonly BillingCompanyInfo[],
  realChargesInMonth: readonly RealChargeWithCompany[],
  now: Date,
  managedAnthropicCentsByCompany?: ReadonlyMap<string, number>,
): { charges: AdminChargeDto[]; summary: BillingSummary } {
  const realDtos = realChargesInMonth.map((charge) =>
    toRealChargeDto(charge, now),
  );
  const companiesWithSubscription = new Set(
    realChargesInMonth
      .filter((charge) => charge.kind === "subscription")
      .map((charge) => charge.companyId),
  );
  const companiesWithAnthropicReimbursement = new Set(
    realChargesInMonth
      .filter((charge) => charge.kind === "anthropic_reimbursement")
      .map((charge) => charge.companyId),
  );

  let mrrCents = 0;
  const expectedDtos: AdminChargeDto[] = [];

  for (const company of companies) {
    if (company.archivedAt !== null) continue;
    const profile = company.billingProfile;
    if (profile && isBillingActiveForMonth(profile, month)) {
      mrrCents += profile.monthlyFeeCents;
      if (!companiesWithSubscription.has(company.id)) {
        expectedDtos.push(
          synthesizeExpectedCharge(company, profile, month, now),
        );
      }
    }
    if (
      isAnthropicRebillingActiveForMonth(profile, month) &&
      !companiesWithAnthropicReimbursement.has(company.id)
    ) {
      const anthropicCents =
        managedAnthropicCentsByCompany?.get(company.id) ?? 0;
      if (anthropicCents > 0) {
        expectedDtos.push(
          synthesizeExpectedAnthropicCharge(
            company,
            anthropicCents,
            month,
            now,
          ),
        );
      }
    }
  }

  const charges = sortAdminCharges([...realDtos, ...expectedDtos]);
  const summary = computeBillingSummary(mrrCents, charges);
  return { charges, summary };
}

export type CompanyChargeContext = {
  id: string;
  name: string;
  slug: string;
  archivedAt: Date | null;
  billingProfile: {
    monthlyFeeCents: number;
    billingDay: number;
    billingStartMonth: string | null;
    status: ClientBillingStatus;
    anthropicPaidByPlatform: boolean;
  } | null;
};

/**
 * Builds the full charge history for a single company: persisted charges plus synthesized
 * expected monthly `subscription` and `anthropic_reimbursement` charges from `billingStartMonth`
 * through `billingCurrentMonth` (capped at the latest 12 months), sorted newest-month first.
 */
export async function buildCompanyCharges(
  ctx: AppContext,
  company: CompanyChargeContext,
  realCharges: readonly RealChargeWithCompany[],
  now: Date,
  billingCurrentMonth = currentMonthInTz(now, PLATFORM_TIME_ZONE),
): Promise<AdminChargeDto[]> {
  const chargeDtos: AdminChargeDto[] = realCharges.map((charge) =>
    toRealChargeDto(charge, now),
  );
  const profile = company.billingProfile;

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
  }

  chargeDtos.sort((a, b) => {
    if (a.month !== b.month) return b.month.localeCompare(a.month);
    if (a.kind !== b.kind) return KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
    const aTime = a.createdAt ? a.createdAt.getTime() : 0;
    const bTime = b.createdAt ? b.createdAt.getTime() : 0;
    return bTime - aTime;
  });

  return chargeDtos;
}

export type AbsorbedAnthropicCompanyRow = {
  companyId: string;
  companyName: string;
  companySlug: string;
  calls: number;
  usd: number;
  cents: number;
  usdCents: number;
};

/**
 * Selects companies whose Anthropic API usage in `month` is covered by the platform:
 * active/trial profiles with `anthropicPaidByPlatform = true` inside their billing window,
 * plus any company that already has a persisted non-waived `anthropic_reimbursement` charge
 * in `month` (so turning off the flag later never distorts historical P&L).
 */
export function absorbedCompaniesForMonth(
  companies: readonly Pick<
    BillingCompanyInfo,
    "id" | "name" | "slug" | "billingProfile"
  >[],
  month: string,
  realChargesInMonth: readonly {
    companyId: string;
    kind: ClientChargeKind;
    status: ClientChargeStatus;
  }[] = [],
): Array<{ id: string; name: string; slug: string }> {
  const persistedReimbursedIds = new Set(
    realChargesInMonth
      .filter(
        (charge) =>
          charge.kind === "anthropic_reimbursement" &&
          charge.status !== "waived",
      )
      .map((charge) => charge.companyId),
  );
  return companies
    .filter(
      (company) =>
        isAnthropicAbsorbedForMonth(company.billingProfile, month) ||
        persistedReimbursedIds.has(company.id),
    )
    .map((company) => ({
      id: company.id,
      name: company.name,
      slug: company.slug,
    }));
}

/**
 * Queries `LlmUsage` in `month` for companies with `anthropicPaidByPlatform = true`
 * and returns per-company breakdown plus exact summed USD cents.
 */
export async function loadAbsorbedAnthropicForMonth(
  ctx: AppContext,
  month: string,
  absorbedCompanies: readonly { id: string; name: string; slug: string }[],
  db: Prisma.TransactionClient | AppContext["db"] = ctx.db,
): Promise<{ totalCents: number; rows: AbsorbedAnthropicCompanyRow[] }> {
  if (absorbedCompanies.length === 0) {
    return { totalCents: 0, rows: [] };
  }
  const { start, end } = monthBoundsUtc(month, PLATFORM_TIME_ZONE);
  const companyIds = absorbedCompanies.map((c) => c.id);
  const usageRows = await db.llmUsage.groupBy({
    by: ["companyId", "model"],
    where: {
      companyId: { in: companyIds },
      createdAt: { gte: start, lt: end },
    },
    _count: { _all: true },
    _sum: {
      inputTokens: true,
      outputTokens: true,
      cacheReadTokens: true,
      cacheWriteTokens: true,
    },
  });

  const totals = new Map<string, { calls: number; usd: number }>();
  for (const row of usageRows) {
    const entry = totals.get(row.companyId) ?? { calls: 0, usd: 0 };
    entry.calls += row._count._all;
    const usd = anthropicUsd(row.model, {
      inputTokens: row._sum.inputTokens ?? 0,
      outputTokens: row._sum.outputTokens ?? 0,
      cacheReadTokens: row._sum.cacheReadTokens ?? 0,
      cacheWriteTokens: row._sum.cacheWriteTokens ?? 0,
    });
    if (usd !== null) entry.usd += usd;
    totals.set(row.companyId, entry);
  }

  const rows: AbsorbedAnthropicCompanyRow[] = absorbedCompanies
    .map((company) => {
      const entry = totals.get(company.id) ?? { calls: 0, usd: 0 };
      const cents = usdToCents(entry.usd);
      return {
        companyId: company.id,
        companyName: company.name,
        companySlug: company.slug,
        calls: entry.calls,
        usd: roundUsd(entry.usd),
        cents,
        usdCents: cents,
      };
    })
    .sort(
      (a, b) =>
        b.cents - a.cents || a.companyName.localeCompare(b.companyName, "es"),
    );

  const totalCents = rows.reduce((sum, row) => sum + row.cents, 0);
  return { totalCents, rows };
}

/**
 * Counts current calendar-month non-failed, non-imported messages per company
 * in each company's own timezone (matching Kapso's monthly message quota).
 */
export async function loadCurrentMonthMessageCountsByCompany(
  ctx: AppContext,
  companies: readonly { id: string; timezone: string }[],
  now: Date,
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (companies.length === 0) return result;

  const byTimezone = new Map<string, string[]>();
  for (const company of companies) {
    const ids = byTimezone.get(company.timezone) ?? [];
    ids.push(company.id);
    byTimezone.set(company.timezone, ids);
  }

  const notFailed = {
    OR: [{ status: null }, { status: { not: "failed" } }],
  } satisfies Prisma.MessageWhereInput;

  await Promise.all(
    [...byTimezone.entries()].map(async ([tz, companyIds]) => {
      const month = currentMonthInTz(now, tz);
      const { start, end } = monthBoundsUtc(month, tz);
      const grouped = await ctx.db.message.groupBy({
        by: ["companyId"],
        where: {
          AND: [
            {
              companyId: { in: companyIds },
              sentAt: { gte: start, lt: end },
              imported: false,
            },
            notFailed,
          ],
        },
        _count: { _all: true },
      });
      for (const row of grouped) {
        result.set(row.companyId, row._count._all);
      }
    }),
  );

  return result;
}
