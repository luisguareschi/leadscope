import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { parseInput } from "../../http/validate.js";
import { listAuditQuerySchema } from "./admin-params.js";
import { listAdminAudit } from "./list-audit.service.js";

export function listAuditController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const query = parseInput(listAuditQuerySchema, req.query);
    res.json({ entries: await listAdminAudit(ctx, query) });
  };
}
