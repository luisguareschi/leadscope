import type { AppContext } from "../../context.js";
import { conflict, notFound } from "../../lib/http-error.js";
import {
  CLIENT_INVOICE_INCLUDE,
  toClientInvoiceDto,
  type ClientInvoiceDto,
} from "./invoice-dto.js";

export type VoidInvoiceInput = {
  reason?: string | null;
};

export async function voidAdminInvoice(
  ctx: AppContext,
  invoiceId: string,
  input: VoidInvoiceInput,
): Promise<ClientInvoiceDto> {
  const now = ctx.now();

  return ctx.db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "ClientInvoice" WHERE "id" = ${invoiceId} FOR UPDATE
    `;
    if (!locked[0]) throw notFound("Factura no encontrada");

    const existing = await tx.clientInvoice.findUniqueOrThrow({
      where: { id: invoiceId },
      select: { id: true, status: true },
    });
    if (existing.status === "voided") {
      throw conflict("La factura ya está anulada.");
    }

    await tx.clientCharge.updateMany({
      where: { invoiceId },
      data: { invoiceId: null },
    });

    const updated = await tx.clientInvoice.update({
      where: { id: invoiceId },
      data: {
        status: "voided",
        voidedAt: now,
        voidReason: input.reason?.trim() || null,
      },
      include: CLIENT_INVOICE_INCLUDE,
    });

    return toClientInvoiceDto(updated);
  });
}
