import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { parseInput } from "../../http/validate.js";
import {
  invoiceIdParamsSchema,
  voidInvoiceBodySchema,
} from "./admin-params.js";
import { voidAdminInvoice } from "./void-invoice.service.js";

export function voidInvoiceController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const { invoiceId } = parseInput(invoiceIdParamsSchema, req.params);
    const body = parseInput(voidInvoiceBodySchema, req.body ?? {});
    const invoice = await voidAdminInvoice(ctx, invoiceId, body);
    res.json({ invoice });
  };
}
