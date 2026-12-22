import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { sessionOf } from "../../http/require-session.js";
import { parseInput } from "../../http/validate.js";
import { createInvoiceBodySchema } from "./admin-params.js";
import { createAdminInvoice } from "./create-invoice.service.js";

export function createInvoiceController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const body = parseInput(createInvoiceBodySchema, req.body);
    const { sessionEmail } = sessionOf(req);
    const invoice = await createAdminInvoice(ctx, body, sessionEmail);
    res.status(201).json({ invoice });
  };
}
