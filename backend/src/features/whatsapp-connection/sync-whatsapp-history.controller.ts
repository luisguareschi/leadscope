import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint } from "../../http/endpoint.js";
import { syncWhatsappHistory } from "./sync-whatsapp-history.service.js";

export function syncWhatsappHistoryController(ctx: AppContext): RequestHandler {
  return defineEndpoint("syncWhatsappHistory", {
    summary: "Sincronizar historial reciente de conversaciones desde Kapso",
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      return syncWhatsappHistory(ctx, companyId);
    },
  });
}
