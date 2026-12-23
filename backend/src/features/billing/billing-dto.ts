import type {
  ClientBillingStatus,
  ClientChargeKind,
  ClientChargeStatus,
} from "../../generated/prisma/client.js";
import { computeBillingSummary } from "../admin/finance-math.js";
import {
  DEFAULT_ISSUER_NAME,
  type ClientInvoiceWithRelations,
} from "../admin/invoice-dto.js";
import type {
  AdminChargeDto,
  MonthPaymentStatus,
} from "../admin/shared-queries.js";

export type ClientBillingPlan = {
  configured: boolean;
  monthlyFeeCents: number;
  billingDay: number;
  billingStartMonth: string | null;
  status: ClientBillingStatus;
  anthropicPaidByPlatform: boolean;
};

export type ClientBillingSummary = {
  currentMonth: string;
  pendingCents: number;
  overdueCents: number;
  overdueCount: number;
  pendingCount: number;
  paidCents: number;
  paidCount: number;
  issuedInvoicesCount: number;
  nextDueDate: Date | null;
};

export type ClientBillingChargeDto = {
  id: string | null;
  synthetic: boolean;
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
  invoice: { id: string; number: string } | null;
};

export type ClientBillingInvoiceItemDto = {
  id: string;
  description: string;
  periodMonth: string | null;
  amountCents: number;
};

export type ClientBillingInvoiceDto = {
  id: string;
  number: string;
  issueDate: Date;
  dueDate: Date | null;
  recipientName: string;
  notes: string | null;
  totalCents: number;
  updatedAt: Date;
  items: ClientBillingInvoiceItemDto[];
};

export type ClientPaymentInfoDto = {
  issuerName: string;
  issuerEmail: string | null;
  issuerPhone: string | null;
  paymentDetails: string | null;
};

export type ClientBillingOverview = {
  company: { id: string; name: string };
  plan: ClientBillingPlan;
  summary: ClientBillingSummary;
  paymentInfo: ClientPaymentInfoDto | null;
  charges: ClientBillingChargeDto[];
  invoices: ClientBillingInvoiceDto[];
};

function nonEmptyOrNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export function toClientBillingPlan(
  profile: {
    monthlyFeeCents: number;
    billingDay: number;
    billingStartMonth: string | null;
    status: ClientBillingStatus;
    anthropicPaidByPlatform: boolean;
  } | null,
): ClientBillingPlan {
  if (!profile) {
    return {
      configured: false,
      monthlyFeeCents: 0,
      billingDay: 1,
      billingStartMonth: null,
      status: "active",
      anthropicPaidByPlatform: false,
    };
  }
  return {
    configured: true,
    monthlyFeeCents: profile.monthlyFeeCents,
    billingDay: profile.billingDay,
    billingStartMonth: profile.billingStartMonth,
    status: profile.status,
    anthropicPaidByPlatform: profile.anthropicPaidByPlatform,
  };
}

export function toClientBillingChargeDto(
  charge: AdminChargeDto,
): ClientBillingChargeDto {
  return {
    id: charge.id,
    synthetic: charge.synthetic,
    month: charge.month,
    kind: charge.kind,
    description: charge.description,
    amountCents: charge.amountCents,
    status: charge.status,
    overdue: charge.overdue,
    effectiveStatus: charge.effectiveStatus,
    dueDate: charge.dueDate,
    paidAt: charge.paidAt,
    paymentMethod: charge.paymentMethod,
    invoice:
      charge.invoice?.status === "issued"
        ? { id: charge.invoice.id, number: charge.invoice.number }
        : null,
  };
}

export function toClientBillingInvoiceDto(
  row: ClientInvoiceWithRelations,
): ClientBillingInvoiceDto {
  return {
    id: row.id,
    number: row.number,
    issueDate: row.issueDate,
    dueDate: row.dueDate,
    recipientName: row.recipientName,
    notes: row.notes,
    totalCents: row.totalCents,
    updatedAt: row.updatedAt,
    items: row.items.map((item) => ({
      id: item.id,
      description: item.description,
      periodMonth: item.periodMonth,
      amountCents: item.amountCents,
    })),
  };
}

export function toClientPaymentInfoDto(
  row: {
    issuerName: string;
    issuerEmail: string | null;
    issuerPhone: string | null;
    paymentDetails: string | null;
  } | null,
): ClientPaymentInfoDto | null {
  if (!row) return null;
  const issuerEmail = nonEmptyOrNull(row.issuerEmail);
  const issuerPhone = nonEmptyOrNull(row.issuerPhone);
  const paymentDetails = nonEmptyOrNull(row.paymentDetails);
  if (!paymentDetails && !issuerEmail && !issuerPhone) {
    return null;
  }
  return {
    issuerName: row.issuerName.trim() || DEFAULT_ISSUER_NAME,
    issuerEmail,
    issuerPhone,
    paymentDetails,
  };
}

export function computeClientBillingSummary(
  currentMonth: string,
  charges: readonly Pick<
    ClientBillingChargeDto,
    "status" | "amountCents" | "overdue" | "dueDate"
  >[],
  issuedInvoicesCount: number,
): ClientBillingSummary {
  const base = computeBillingSummary(0, charges);
  let nextDueDate: Date | null = null;

  for (const charge of charges) {
    if (charge.status !== "pending" || !charge.dueDate) continue;
    if (
      nextDueDate === null ||
      charge.dueDate.getTime() < nextDueDate.getTime()
    ) {
      nextDueDate = charge.dueDate;
    }
  }

  return {
    currentMonth,
    pendingCents: base.pendingCents,
    overdueCents: base.overdueCents,
    overdueCount: base.overdueCount,
    pendingCount: base.pendingCount,
    paidCents: base.collectedCents,
    paidCount: base.paidCount,
    issuedInvoicesCount,
    nextDueDate,
  };
}
