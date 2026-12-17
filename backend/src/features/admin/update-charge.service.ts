import type { AppContext } from "../../context.js";
import type { ClientChargeStatus } from "../../generated/prisma/client.js";
import { notFound } from "../../lib/http-error.js";
import { toRealChargeDto, type AdminChargeDto } from "./shared-queries.js";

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
    select: { id: true, status: true, paidAt: true },
  });
  if (!existing) throw notFound("Cobro no encontrado");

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
    include: { company: { select: { id: true, name: true, slug: true } } },
  });

  return toRealChargeDto(updated, now);
}
