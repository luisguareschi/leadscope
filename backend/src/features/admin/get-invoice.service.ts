import type { AppContext } from "../../context.js";
import { notFound } from "../../lib/http-error.js";
import {
  CLIENT_INVOICE_INCLUDE,
  toClientInvoiceDto,
  type ClientInvoiceDto,
} from "./invoice-dto.js";

export async function getAdminInvoice(
  ctx: AppContext,
  invoiceId: string,
): Promise<ClientInvoiceDto> {
  const row = await ctx.db.clientInvoice.findUnique({
    where: { id: invoiceId },
    include: CLIENT_INVOICE_INCLUDE,
  });
  if (!row) throw notFound("Factura no encontrada");
  return toClientInvoiceDto(row);
}
