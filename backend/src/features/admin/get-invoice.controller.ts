import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { parseInput } from "../../http/validate.js";
import { invoiceIdParamsSchema } from "./admin-params.js";
import { getAdminInvoice } from "./get-invoice.service.js";

export function getInvoiceController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const { invoiceId } = parseInput(invoiceIdParamsSchema, req.params);
    res.json({ invoice: await getAdminInvoice(ctx, invoiceId) });
  };
}
