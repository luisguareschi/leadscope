import { z } from "zod";
import { kapsoPlanSchema } from "../../companies/kapso-plan.js";
import { zonedDayStart } from "../metrics/time-zone.js";
import { resolveCalendarDateInPlatformTz } from "./invoice-dto.js";
import { PLATFORM_TIME_ZONE } from "./month-math.js";

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const BOUNDED_MONTH_RE = /^(?:20\d{2}|21\d{2})-(?:0[1-9]|1[0-2])$/;
const DATE_YEAR_RANGE_MESSAGE =
  "La fecha debe estar entre los años 2000 y 2199.";

function isRealDateStr(value: string): boolean {
  if (!DATE_ONLY_RE.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  );
}

/** Accepts either `YYYY-MM-DD` (stored at 00:00 in platform timezone) or a full ISO datetime string. */
export const dateInputSchema = z.string().transform((raw, ctx): Date => {
  const trimmed = raw.trim();
  if (DATE_ONLY_RE.test(trimmed)) {
    const year = Number(trimmed.slice(0, 4));
    if (year < 2000 || year > 2199) {
      ctx.addIssue({ code: "custom", message: DATE_YEAR_RANGE_MESSAGE });
      return z.NEVER;
    }
    if (!isRealDateStr(trimmed)) {
      ctx.addIssue({ code: "custom", message: "La fecha no existe." });
      return z.NEVER;
    }
    return zonedDayStart(trimmed, PLATFORM_TIME_ZONE);
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    ctx.addIssue({ code: "custom", message: "Fecha inválida." });
    return z.NEVER;
  }
  const utcYear = parsed.getUTCFullYear();
  if (utcYear < 1999 || utcYear > 2200) {
    ctx.addIssue({ code: "custom", message: DATE_YEAR_RANGE_MESSAGE });
    return z.NEVER;
  }
  const resolvedYear = Number(
    resolveCalendarDateInPlatformTz(parsed).split("-")[0],
  );
  if (resolvedYear < 2000 || resolvedYear > 2199) {
    ctx.addIssue({ code: "custom", message: DATE_YEAR_RANGE_MESSAGE });
    return z.NEVER;
  }
  return parsed;
});

export const monthSchema = z
  .string("Usa el formato AAAA-MM.")
  .regex(BOUNDED_MONTH_RE, "Usa el formato AAAA-MM entre 2000 y 2199.");

export const optionalMonthQuerySchema = z.object({
  month: monthSchema.optional(),
});

export const companyIdParamsSchema = z.object({
  companyId: z.string().min(1),
});

export const chargeIdParamsSchema = z.object({
  chargeId: z.string().min(1),
});

export const costIdParamsSchema = z.object({
  costId: z.string().min(1),
});

export const invoiceIdParamsSchema = z.object({
  invoiceId: z.string().min(1),
});

export const updateBillingSettingsBodySchema = z.strictObject({
  issuerName: z.string().trim().min(1).max(120),
  issuerEmail: z.string().trim().max(160).nullable().optional(),
  issuerPhone: z.string().trim().max(60).nullable().optional(),
  issuerAddress: z.string().trim().max(500).nullable().optional(),
  paymentDetails: z.string().trim().max(1000).nullable().optional(),
  footerNotes: z.string().trim().max(1000).nullable().optional(),
  invoicePrefix: z
    .string()
    .trim()
    .regex(
      /^[A-Za-z0-9]{1,10}$/,
      "El prefijo debe tener entre 1 y 10 letras o números.",
    )
    .transform((v) => v.toUpperCase())
    .default("FAC"),
});

export const listInvoicesQuerySchema = z.object({
  companyId: z.string().trim().optional(),
  month: monthSchema.optional(),
  status: z.enum(["issued", "voided", "all"]).default("all"),
});

export const invoiceChargeRefSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("persisted"),
    chargeId: z.string().min(1),
    description: z.string().trim().min(1).max(200).optional(),
  }),
  z.strictObject({
    type: z.literal("expected"),
    month: monthSchema,
    kind: z.enum(["subscription", "anthropic_reimbursement"]),
    description: z.string().trim().min(1).max(200).optional(),
    amountCents: z.number().int().min(0).max(100_000_000).optional(),
  }),
]);

export const createInvoiceBodySchema = z.strictObject({
  companyId: z.string().min(1),
  charges: z
    .array(invoiceChargeRefSchema)
    .min(1, "Selecciona al menos un cobro.")
    .max(30, "Puedes incluir hasta 30 cobros por factura."),
  recipientName: z.string().trim().min(1).max(160).optional(),
  issueDate: dateInputSchema.optional(),
  dueDate: dateInputSchema.nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

export const voidInvoiceBodySchema = z.strictObject({
  reason: z.string().trim().max(500).nullable().optional(),
});

export const updateKapsoPlanBodySchema = z.strictObject({
  kapsoPlan: kapsoPlanSchema,
});

export const updateCompanyBillingBodySchema = z.strictObject({
  monthlyFeeCents: z.number().int().min(0).max(100_000_000),
  billingDay: z.number().int().min(1).max(28).default(1),
  billingStartMonth: monthSchema.nullable().optional(),
  status: z.enum(["active", "trial", "paused", "cancelled"]).default("active"),
  anthropicPaidByPlatform: z.boolean().default(false),
  notes: z.string().max(4000).nullable().optional(),
});

export const listUsersQuerySchema = z.object({
  search: z.string().trim().optional(),
  companyId: z.string().trim().optional(),
  status: z.enum(["active", "archived", "all"]).default("all"),
});

export const createChargeBodySchema = z.strictObject({
  companyId: z.string().min(1),
  month: monthSchema,
  kind: z
    .enum(["subscription", "anthropic_reimbursement", "one_time"])
    .default("one_time"),
  description: z.string().trim().min(1).max(200).optional(),
  amountCents: z.number().int().min(0).max(100_000_000),
  status: z.enum(["pending", "paid", "waived"]).default("pending"),
  dueDate: dateInputSchema.nullable().optional(),
  paidAt: dateInputSchema.nullable().optional(),
  paymentMethod: z.string().trim().max(100).nullable().optional(),
  notes: z.string().trim().max(4000).nullable().optional(),
});

export const updateChargeBodySchema = z.strictObject({
  description: z.string().trim().min(1).max(200).optional(),
  amountCents: z.number().int().min(0).max(100_000_000).optional(),
  status: z.enum(["pending", "paid", "waived"]).optional(),
  dueDate: dateInputSchema.nullable().optional(),
  paidAt: dateInputSchema.nullable().optional(),
  paymentMethod: z.string().trim().max(100).nullable().optional(),
  notes: z.string().trim().max(4000).nullable().optional(),
});

export const markCompanyPaidBodySchema = z.strictObject({
  month: monthSchema,
  kind: z
    .enum(["subscription", "anthropic_reimbursement"])
    .default("subscription"),
  amountCents: z.number().int().min(0).max(100_000_000).optional(),
  paidAt: dateInputSchema.nullable().optional(),
  paymentMethod: z.string().trim().max(100).nullable().optional(),
  notes: z.string().trim().max(4000).nullable().optional(),
});

const costCategorySchema = z.enum([
  "infrastructure",
  "ai",
  "messaging",
  "domain",
  "software",
  "other",
]);

const costFrequencySchema = z.enum(["monthly", "yearly", "one_time"]);

export const createCostBodySchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  category: costCategorySchema.default("infrastructure"),
  frequency: costFrequencySchema.default("monthly"),
  amountCents: z.number().int().min(0).max(100_000_000),
  startMonth: monthSchema,
  endMonth: monthSchema.nullable().optional(),
  notes: z.string().trim().max(4000).nullable().optional(),
});

export const updateCostBodySchema = z.strictObject({
  name: z.string().trim().min(1).max(120).optional(),
  category: costCategorySchema.optional(),
  frequency: costFrequencySchema.optional(),
  amountCents: z.number().int().min(0).max(100_000_000).optional(),
  startMonth: monthSchema.optional(),
  endMonth: monthSchema.nullable().optional(),
  notes: z.string().trim().max(4000).nullable().optional(),
  effectiveFromMonth: monthSchema.optional(),
});

export const listAuditQuerySchema = z.object({
  companyId: z.string().trim().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
