import type { AppContext } from "../../context.js";
import { badRequest, conflict, notFound } from "../../lib/http-error.js";
import { isUniqueViolation } from "../../lib/prisma.js";
import {
  PLATFORM_TIME_ZONE,
  billingDueDate,
  monthEndDueDate,
} from "./month-math.js";
import {
  ADMIN_CHARGE_INCLUDE,
  loadAbsorbedAnthropicForMonth,
  toRealChargeDto,
  type AdminChargeDto,
} from "./shared-queries.js";

export type MarkCompanyPaidInput = {
  month: string;
  kind?: "subscription" | "anthropic_reimbursement";
  amountCents?: number;
  paidAt?: Date | null;
  paymentMethod?: string | null;
  notes?: string | null;
};

export async function markCompanySubscriptionPaid(
  ctx: AppContext,
  companyId: string,
  input: MarkCompanyPaidInput,
): Promise<AdminChargeDto> {
  const now = ctx.now();
  const paidAt = input.paidAt ?? now;
  const kind = input.kind ?? "subscription";

  return ctx.db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Company" WHERE "id" = ${companyId} FOR UPDATE
    `;
    if (!locked[0]) throw notFound("Empresa no encontrada");

    const company = await tx.company.findUniqueOrThrow({
      where: { id: companyId },
      select: {
        id: true,
        name: true,
        slug: true,
        billingProfile: {
          select: { monthlyFeeCents: true, billingDay: true },
        },
      },
    });

    const existing = await tx.clientCharge.findFirst({
      where: { companyId, month: input.month, kind },
      select: {
        id: true,
        status: true,
        paidAt: true,
        amountCents: true,
        invoiceId: true,
      },
    });

    if (existing) {
      if (
        existing.invoiceId !== null &&
        input.amountCents !== undefined &&
        input.amountCents !== existing.amountCents
      ) {
        throw conflict(
          "Anula la factura antes de cambiar el importe de este cobro.",
        );
      }
      const nextPaidAt =
        input.paidAt !== undefined
          ? (input.paidAt ?? now)
          : existing.status === "paid" && existing.paidAt
            ? existing.paidAt
            : now;
      const updated = await tx.clientCharge.update({
        where: { id: existing.id },
        data: {
          status: "paid",
          paidAt: nextPaidAt,
          ...(input.amountCents !== undefined
            ? { amountCents: input.amountCents }
            : {}),
          ...(input.paymentMethod !== undefined
            ? { paymentMethod: input.paymentMethod?.trim() || null }
            : {}),
          ...(input.notes !== undefined
            ? { notes: input.notes?.trim() || null }
            : {}),
        },
        include: ADMIN_CHARGE_INCLUDE,
      });
      return toRealChargeDto(updated, now);
    }

    let amountCents = input.amountCents;
    if (amountCents === undefined) {
      if (kind === "anthropic_reimbursement") {
        const usage = await loadAbsorbedAnthropicForMonth(
          ctx,
          input.month,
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

    const dueDate =
      kind === "anthropic_reimbursement"
        ? monthEndDueDate(input.month, PLATFORM_TIME_ZONE)
        : billingDueDate(
            input.month,
            company.billingProfile?.billingDay ?? 1,
            PLATFORM_TIME_ZONE,
          );

    try {
      const created = await tx.clientCharge.create({
        data: {
          companyId,
          month: input.month,
          kind,
          description:
            kind === "anthropic_reimbursement"
              ? "Consumo Anthropic"
              : "Abono mensual",
          amountCents,
          status: "paid",
          dueDate,
          paidAt,
          paymentMethod: input.paymentMethod?.trim() || null,
          notes: input.notes?.trim() || null,
        },
        include: ADMIN_CHARGE_INCLUDE,
      });
      return toRealChargeDto(created, now);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict("El cobro de este mes ya fue registrado.");
      }
      throw error;
    }
  });
}
