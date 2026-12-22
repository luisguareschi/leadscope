import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { sendSafeStoredFile } from "../../http/safe-file-response.js";
import { parseInput } from "../../http/validate.js";
import { invoiceIdParamsSchema } from "./admin-params.js";
import { getAdminInvoice } from "./get-invoice.service.js";
import { toInvoicePdfData } from "./invoice-dto.js";
import { renderInvoicePdf } from "./invoice-pdf.js";

export function getInvoicePdfController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const { invoiceId } = parseInput(invoiceIdParamsSchema, req.params);
    const invoice = await getAdminInvoice(ctx, invoiceId);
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
