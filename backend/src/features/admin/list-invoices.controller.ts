import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { parseInput } from "../../http/validate.js";
import { listInvoicesQuerySchema } from "./admin-params.js";
import { listAdminInvoices } from "./list-invoices.service.js";

export function listInvoicesController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const query = parseInput(listInvoicesQuerySchema, req.query);
    res.json({ invoices: await listAdminInvoices(ctx, query) });
  };
}
