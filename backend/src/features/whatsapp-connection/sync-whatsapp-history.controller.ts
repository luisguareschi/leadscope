import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { syncWhatsappHistory } from "./sync-whatsapp-history.service.js";

export function syncWhatsappHistoryController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const { companyId } = companyAccessOf(req);
    res.json(await syncWhatsappHistory(ctx, companyId));
  };
}
