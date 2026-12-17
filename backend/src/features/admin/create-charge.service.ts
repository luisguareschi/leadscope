import type { AppContext } from "../../context.js";
import type {
  ClientChargeKind,
  ClientChargeStatus,
} from "../../generated/prisma/client.js";
import { conflict, notFound } from "../../lib/http-error.js";
import { isUniqueViolation } from "../../lib/prisma.js";
import {
  PLATFORM_TIME_ZONE,
  billingDueDate,
  monthEndDueDate,
} from "./month-math.js";
import { toRealChargeDto, type AdminChargeDto } from "./shared-queries.js";

export type CreateChargeInput = {
  companyId: string;
  month: string;
  kind: ClientChargeKind;
  description?: string;
  amountCents: number;
  status: ClientChargeStatus;
  dueDate?: Date | null;
  paidAt?: Date | null;
  paymentMethod?: string | null;
  notes?: string | null;
};

export async function createClientCharge(
  ctx: AppContext,
  input: CreateChargeInput,
): Promise<AdminChargeDto> {
  const now = ctx.now();
  const description =
    input.description?.trim() ||
    (input.kind === "subscription"
      ? "Abono mensual"
      : input.kind === "anthropic_reimbursement"
        ? "Consumo Anthropic"
        : "Cargo adicional");

  const paidAt =
    input.paidAt !== undefined
      ? input.paidAt
      : input.status === "paid"
        ? now
        : null;

  try {
    return await ctx.db.$transaction(async (tx) => {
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
          billingProfile: { select: { billingDay: true } },
        },
      });

      const dueDate =
        input.dueDate !== undefined
          ? input.dueDate
          : input.kind === "subscription"
            ? billingDueDate(
                input.month,
                company.billingProfile?.billingDay ?? 1,
                PLATFORM_TIME_ZONE,
              )
            : input.kind === "anthropic_reimbursement"
              ? monthEndDueDate(input.month, PLATFORM_TIME_ZONE)
              : null;

      const created = await tx.clientCharge.create({
        data: {
          companyId: input.companyId,
          month: input.month,
          kind: input.kind,
          description,
          amountCents: input.amountCents,
          status: input.status,
          dueDate,
          paidAt,
          paymentMethod: input.paymentMethod?.trim() || null,
          notes: input.notes?.trim() || null,
        },
        include: { company: { select: { id: true, name: true, slug: true } } },
      });
      return toRealChargeDto(created, now);
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw conflict(
        input.kind === "anthropic_reimbursement"
          ? "Ya existe un cobro de consumo Anthropic para esta empresa en ese mes."
          : "Ya existe un abono mensual para esta empresa en ese mes.",
      );
    }
    throw error;
  }
}
