import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { sendSafeStoredFile } from "../../http/safe-file-response.js";
import { parseInput } from "../../http/validate.js";
import { notFound } from "../../lib/http-error.js";
import { invoiceIdParamsSchema } from "../admin/admin-params.js";
import {
  CLIENT_INVOICE_INCLUDE,
  toClientInvoiceDto,
  toInvoicePdfData,
} from "../admin/invoice-dto.js";
import { renderInvoicePdf } from "../admin/invoice-pdf.js";

export function getInvoicePdfController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const access = companyAccessOf(req);
    const { invoiceId } = parseInput(invoiceIdParamsSchema, req.params);
    const row = await ctx.db.clientInvoice.findFirst({
      where: {
        id: invoiceId,
        companyId: access.companyId,
        status: "issued",
      },
      include: CLIENT_INVOICE_INCLUDE,
    });
    if (!row) throw notFound("Factura no encontrada");

    const invoice = toClientInvoiceDto(row);
    const data = await renderInvoicePdf(toInvoicePdfData(invoice));
    const download = req.query.download === "1";

    sendSafeStoredFile(res, {
      data,
      mimeType: "application/pdf",
      fileName: `${invoice.number}.pdf`,
      disposition: download ? "attachment" : "inline",
      cacheControl: "private, no-store",
    });
  };
}
