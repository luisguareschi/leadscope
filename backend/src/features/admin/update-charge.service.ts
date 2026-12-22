import type { AppContext } from "../../context.js";
import type { ClientChargeStatus } from "../../generated/prisma/client.js";
import { conflict, notFound } from "../../lib/http-error.js";
import {
  ADMIN_CHARGE_INCLUDE,
  toRealChargeDto,
  type AdminChargeDto,
} from "./shared-queries.js";

export type UpdateChargeInput = {
  description?: string;
  amountCents?: number;
  status?: ClientChargeStatus;
  dueDate?: Date | null;
  paidAt?: Date | null;
  paymentMethod?: string | null;
  notes?: string | null;
};

export async function updateClientCharge(
  ctx: AppContext,
  chargeId: string,
  input: UpdateChargeInput,
): Promise<AdminChargeDto> {
  const existing = await ctx.db.clientCharge.findUnique({
    where: { id: chargeId },
    select: { id: true, status: true, paidAt: true, invoiceId: true },
  });
  if (!existing) throw notFound("Cobro no encontrado");
  if (input.status === "waived" && existing.invoiceId !== null) {
    throw conflict("Anula la factura antes de exonerar este cobro.");
  }

  const now = ctx.now();
  let nextPaidAt: Date | null | undefined = input.paidAt;
  if (input.status === "paid") {
    if (nextPaidAt === undefined) {
      nextPaidAt =
        existing.status === "paid" && existing.paidAt ? existing.paidAt : now;
    }
  } else if (input.status === "pending" || input.status === "waived") {
    if (nextPaidAt === undefined) {
      nextPaidAt = null;
    }
  }

  const updated = await ctx.db.clientCharge.update({
    where: { id: chargeId },
    data: {
      ...(input.description !== undefined
        ? { description: input.description }
        : {}),
      ...(input.amountCents !== undefined
        ? { amountCents: input.amountCents }
        : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.dueDate !== undefined ? { dueDate: input.dueDate } : {}),
      ...(nextPaidAt !== undefined ? { paidAt: nextPaidAt } : {}),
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
