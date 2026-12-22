import type { AppContext } from "../../context.js";
import { badRequest, conflict, notFound } from "../../lib/http-error.js";
import { localParts, zonedDayStart } from "../metrics/time-zone.js";
import {
  CLIENT_INVOICE_INCLUDE,
  DEFAULT_INVOICE_PREFIX,
  DEFAULT_ISSUER_NAME,
  formatInvoiceNumber,
  resolveCalendarDateInPlatformTz,
  toClientInvoiceDto,
  type ClientInvoiceDto,
} from "./invoice-dto.js";
import {
  PLATFORM_TIME_ZONE,
  billingDueDate,
  monthEndDueDate,
} from "./month-math.js";
import { loadAbsorbedAnthropicForMonth } from "./shared-queries.js";

export type InvoiceChargeRef =
  | {
      type: "persisted";
      chargeId: string;
      description?: string;
    }
  | {
      type: "expected";
      month: string;
      kind: "subscription" | "anthropic_reimbursement";
      description?: string;
      amountCents?: number;
    };

export type CreateInvoiceInput = {
  companyId: string;
  charges: InvoiceChargeRef[];
  recipientName?: string;
  issueDate?: Date;
  dueDate?: Date | null;
  notes?: string | null;
};

type ResolvedCharge = {
  id: string;
  month: string;
  description: string;
  amountCents: number;
  dueDate: Date | null;
};

export async function createAdminInvoice(
  ctx: AppContext,
  input: CreateInvoiceInput,
  createdByEmail: string,
): Promise<ClientInvoiceDto> {
  const now = ctx.now();

  return ctx.db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Company" WHERE "id" = ${input.companyId} FOR UPDATE
    `;
    if (!locked[0]) throw notFound("Empresa no encontrada");

    const company = await tx.company.findUniqueOrThrow({
      where: { id: input.companyId },
      select: {
        id: true,
        name: true,
        slug: true,
        billingProfile: {
          select: { monthlyFeeCents: true, billingDay: true },
        },
      },
    });

    const issueDateStr = input.issueDate
      ? resolveCalendarDateInPlatformTz(input.issueDate)
      : localParts(now, PLATFORM_TIME_ZONE).dateStr;
    const sequenceYear = Number(issueDateStr.split("-")[0]);
    const issueDate = zonedDayStart(issueDateStr, PLATFORM_TIME_ZONE);

    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(hashtext('client_invoice_seq'), ${sequenceYear}::integer)
    `;

    const seenChargeIds = new Set<string>();
    const resolvedItems: Array<{
      charge: ResolvedCharge;
      description: string;
    }> = [];

    for (const ref of input.charges) {
      let charge: ResolvedCharge;

      if (ref.type === "persisted") {
        const existing = await tx.clientCharge.findFirst({
          where: { id: ref.chargeId, companyId: input.companyId },
          select: {
            id: true,
            month: true,
            description: true,
            amountCents: true,
            status: true,
            dueDate: true,
            invoiceId: true,
          },
        });
        if (!existing) throw notFound("Cobro no encontrado");
        if (existing.status === "waived") {
          throw badRequest("No se puede facturar un cobro exonerado.");
        }
        if (existing.invoiceId !== null) {
          throw conflict("Uno de los cobros ya tiene una factura emitida.");
        }
        charge = existing;
      } else {
        const existing = await tx.clientCharge.findFirst({
          where: {
            companyId: input.companyId,
            month: ref.month,
            kind: ref.kind,
          },
          select: {
            id: true,
            month: true,
            description: true,
            amountCents: true,
            status: true,
            dueDate: true,
            invoiceId: true,
          },
        });

        if (existing) {
          if (existing.status === "waived") {
            throw badRequest("No se puede facturar un cobro exonerado.");
          }
          if (existing.invoiceId !== null) {
            throw conflict("Uno de los cobros ya tiene una factura emitida.");
          }
          charge = existing;
        } else {
          let amountCents = ref.amountCents;
          if (amountCents === undefined) {
            if (ref.kind === "anthropic_reimbursement") {
              const usage = await loadAbsorbedAnthropicForMonth(
                ctx,
                ref.month,
                [company],
                tx,
              );
              amountCents = usage.totalCents;
            } else {
              amountCents = company.billingProfile?.monthlyFeeCents;
            }
          }
          if (amountCents === undefined) {
            throw badRequest(
              "Indica el monto o configura el abono mensual de la empresa.",
            );
          }

          const chargeDueDate =
            ref.kind === "anthropic_reimbursement"
              ? monthEndDueDate(ref.month, PLATFORM_TIME_ZONE)
              : billingDueDate(
                  ref.month,
                  company.billingProfile?.billingDay ?? 1,
                  PLATFORM_TIME_ZONE,
                );

          charge = await tx.clientCharge.create({
            data: {
              companyId: input.companyId,
              month: ref.month,
              kind: ref.kind,
              description:
                ref.kind === "anthropic_reimbursement"
                  ? "Consumo Anthropic"
                  : "Abono mensual",
              amountCents,
              status: "pending",
              dueDate: chargeDueDate,
            },
            select: {
              id: true,
              month: true,
              description: true,
              amountCents: true,
              dueDate: true,
            },
          });
        }
      }

      if (seenChargeIds.has(charge.id)) continue;
      seenChargeIds.add(charge.id);
      resolvedItems.push({
        charge,
        description: ref.description?.trim() || charge.description,
      });
    }

    const settings = await tx.platformBillingSettings.findUnique({
      where: { id: "default" },
    });
    const issuerName = settings?.issuerName || DEFAULT_ISSUER_NAME;
    const prefix = settings?.invoicePrefix || DEFAULT_INVOICE_PREFIX;

    const seqAgg = await tx.clientInvoice.aggregate({
      where: { sequenceYear },
      _max: { sequenceNumber: true },
    });
    const sequenceNumber = (seqAgg._max.sequenceNumber ?? 0) + 1;
    const number = formatInvoiceNumber(prefix, sequenceYear, sequenceNumber);

    let dueDate: Date | null;
    if (input.dueDate !== undefined) {
      dueDate = input.dueDate;
    } else {
      let latest: Date | null = null;
      for (const item of resolvedItems) {
        const candidate = item.charge.dueDate;
        if (candidate && (!latest || candidate.getTime() > latest.getTime())) {
          latest = candidate;
        }
      }
      dueDate = latest;
    }

    const totalCents = resolvedItems.reduce(
      (sum, item) => sum + item.charge.amountCents,
      0,
    );

    const created = await tx.clientInvoice.create({
      data: {
        companyId: company.id,
        number,
        sequenceYear,
        sequenceNumber,
        status: "issued",
        issueDate,
        dueDate,
        recipientName: input.recipientName?.trim() || company.name,
        issuerName,
        issuerEmail: settings?.issuerEmail ?? null,
        issuerPhone: settings?.issuerPhone ?? null,
        issuerAddress: settings?.issuerAddress ?? null,
        paymentDetails: settings?.paymentDetails ?? null,
        footerNotes: settings?.footerNotes ?? null,
        notes: input.notes?.trim() || null,
        totalCents,
        createdByEmail,
        items: {
          create: resolvedItems.map((item, sortOrder) => ({
            chargeId: item.charge.id,
            sortOrder,
            description: item.description,
            periodMonth: item.charge.month,
            amountCents: item.charge.amountCents,
          })),
        },
      },
      select: { id: true },
    });

    const resolvedIds = resolvedItems.map((item) => item.charge.id);
    const updated = await tx.clientCharge.updateMany({
      where: { id: { in: resolvedIds }, invoiceId: null },
      data: { invoiceId: created.id },
    });
    if (updated.count !== resolvedIds.length) {
      throw conflict("Uno de los cobros ya tiene una factura emitida.");
    }

    const hydrated = await tx.clientInvoice.findUniqueOrThrow({
      where: { id: created.id },
      include: CLIENT_INVOICE_INCLUDE,
    });

    return toClientInvoiceDto(hydrated);
  });
}
