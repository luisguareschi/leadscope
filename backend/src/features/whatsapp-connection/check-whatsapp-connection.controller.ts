import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint } from "../../http/endpoint.js";
import { checkWhatsappConnection } from "./check-whatsapp-connection.service.js";

export function checkWhatsappConnectionController(
  ctx: AppContext,
): RequestHandler {
  return defineEndpoint("checkWhatsappConnection", {
    summary: "Verificar la conexión de WhatsApp en Kapso",
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      return checkWhatsappConnection(ctx, companyId);
    },
  });
}
