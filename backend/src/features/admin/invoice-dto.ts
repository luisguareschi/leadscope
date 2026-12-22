import type { ClientInvoiceStatus } from "../../generated/prisma/client.js";
import { localParts } from "../metrics/time-zone.js";
import type { InvoicePdfData } from "./invoice-pdf.js";
import { PLATFORM_TIME_ZONE } from "./month-math.js";

export type PlatformBillingSettingsDto = {
  issuerName: string;
  issuerEmail: string | null;
  issuerPhone: string | null;
  issuerAddress: string | null;
  paymentDetails: string | null;
  footerNotes: string | null;
  invoicePrefix: string;
  updatedAt: Date | null;
};

export type ClientInvoiceItemDto = {
  id: string;
  chargeId: string | null;
  sortOrder: number;
  description: string;
  periodMonth: string | null;
  amountCents: number;
};

export type ClientInvoiceDto = {
  id: string;
  companyId: string;
  companyName: string;
  companySlug: string;
  number: string;
  status: ClientInvoiceStatus;
  issueDate: Date;
  dueDate: Date | null;
  recipientName: string;
  issuerName: string;
  issuerEmail: string | null;
  issuerPhone: string | null;
  issuerAddress: string | null;
  paymentDetails: string | null;
  footerNotes: string | null;
  notes: string | null;
  totalCents: number;
  voidedAt: Date | null;
  voidReason: string | null;
  createdByEmail: string;
  createdAt: Date;
  updatedAt: Date;
  items: ClientInvoiceItemDto[];
  linkedChargeIds: string[];
};

export const CLIENT_INVOICE_INCLUDE = {
  company: { select: { id: true, name: true, slug: true } },
  items: { orderBy: { sortOrder: "asc" as const } },
  charges: { select: { id: true } },
} as const;

export type ClientInvoiceWithRelations = {
  id: string;
  companyId: string;
  number: string;
  status: ClientInvoiceStatus;
  issueDate: Date;
  dueDate: Date | null;
  recipientName: string;
  issuerName: string;
  issuerEmail: string | null;
  issuerPhone: string | null;
  issuerAddress: string | null;
  paymentDetails: string | null;
  footerNotes: string | null;
  notes: string | null;
  totalCents: number;
  voidedAt: Date | null;
  voidReason: string | null;
  createdByEmail: string;
  createdAt: Date;
  updatedAt: Date;
  company: {
    id: string;
    name: string;
    slug: string;
  };
  items: Array<{
    id: string;
    chargeId: string | null;
    sortOrder: number;
    description: string;
    periodMonth: string | null;
    amountCents: number;
  }>;
  charges: Array<{ id: string }>;
};

export const DEFAULT_ISSUER_NAME = "LeadScope";
export const DEFAULT_INVOICE_PREFIX = "FAC";

export function toBillingSettingsDto(
  row: {
    issuerName: string;
    issuerEmail: string | null;
    issuerPhone: string | null;
    issuerAddress: string | null;
    paymentDetails: string | null;
    footerNotes: string | null;
    invoicePrefix: string;
    updatedAt: Date;
  } | null,
): PlatformBillingSettingsDto {
  if (!row) {
    return {
      issuerName: DEFAULT_ISSUER_NAME,
      issuerEmail: null,
      issuerPhone: null,
      issuerAddress: null,
      paymentDetails: null,
      footerNotes: null,
      invoicePrefix: DEFAULT_INVOICE_PREFIX,
      updatedAt: null,
    };
  }
  return {
    issuerName: row.issuerName,
    issuerEmail: row.issuerEmail,
    issuerPhone: row.issuerPhone,
    issuerAddress: row.issuerAddress,
    paymentDetails: row.paymentDetails,
    footerNotes: row.footerNotes,
    invoicePrefix: row.invoicePrefix,
    updatedAt: row.updatedAt,
  };
}

export function toClientInvoiceDto(
  row: ClientInvoiceWithRelations,
): ClientInvoiceDto {
  return {
    id: row.id,
    companyId: row.companyId,
    companyName: row.company.name,
    companySlug: row.company.slug,
    number: row.number,
    status: row.status,
    issueDate: row.issueDate,
    dueDate: row.dueDate,
    recipientName: row.recipientName,
    issuerName: row.issuerName,
    issuerEmail: row.issuerEmail,
    issuerPhone: row.issuerPhone,
    issuerAddress: row.issuerAddress,
    paymentDetails: row.paymentDetails,
    footerNotes: row.footerNotes,
    notes: row.notes,
    totalCents: row.totalCents,
    voidedAt: row.voidedAt,
    voidReason: row.voidReason,
    createdByEmail: row.createdByEmail,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    items: row.items.map((item) => ({
      id: item.id,
      chargeId: item.chargeId,
      sortOrder: item.sortOrder,
      description: item.description,
      periodMonth: item.periodMonth,
      amountCents: item.amountCents,
    })),
    linkedChargeIds: row.charges.map((charge) => charge.id),
  };
}

export function formatInvoiceNumber(
  prefix: string,
  sequenceYear: number,
  sequenceNumber: number,
): string {
  return `${prefix}-${sequenceYear}-${String(sequenceNumber).padStart(4, "0")}`;
}

const SPANISH_MONTHS = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
] as const;

export function formatPeriodMonthEs(month: string | null): string {
  if (!month) return "—";
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return month;
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  const label = SPANISH_MONTHS[monthIdx];
  if (!label) return month;
  return `${label} ${year}`;
}

export function resolveCalendarDateInPlatformTz(date: Date): string {
  return date.getUTCHours() === 0 &&
    date.getUTCMinutes() === 0 &&
    date.getUTCSeconds() === 0 &&
    date.getUTCMilliseconds() === 0
    ? date.toISOString().slice(0, 10)
    : localParts(date, PLATFORM_TIME_ZONE).dateStr;
}

export function formatInvoiceDateEs(date: Date): string {
  const isoDate = resolveCalendarDateInPlatformTz(date);
  const [year, month, day] = isoDate.split("-");
  return `${day}/${month}/${year}`;
}

export function formatUsdCents(cents: number): string {
  const formatted = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);
  return `USD ${formatted}`;
}

export function toInvoicePdfData(invoice: ClientInvoiceDto): InvoicePdfData {
  return {
    number: invoice.number,
    status: invoice.status,
    issueDateLabel: formatInvoiceDateEs(invoice.issueDate),
    dueDateLabel: invoice.dueDate ? formatInvoiceDateEs(invoice.dueDate) : null,
    voidedAtLabel: invoice.voidedAt
      ? formatInvoiceDateEs(invoice.voidedAt)
      : null,
    voidReason: invoice.voidReason,
    recipientName: invoice.recipientName,
    issuerName: invoice.issuerName,
    issuerEmail: invoice.issuerEmail,
    issuerPhone: invoice.issuerPhone,
    issuerAddress: invoice.issuerAddress,
    paymentDetails: invoice.paymentDetails,
    footerNotes: invoice.footerNotes,
    notes: invoice.notes,
    totalFormatted: formatUsdCents(invoice.totalCents),
    items: invoice.items.map((item) => ({
      description: item.description,
      periodLabel: formatPeriodMonthEs(item.periodMonth),
      amountFormatted: formatUsdCents(item.amountCents),
    })),
  };
}
