import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint } from "../../http/endpoint.js";
import { getSettings } from "./get-settings.service.js";

export function getSettingsController(ctx: AppContext): RequestHandler {
  return defineEndpoint("getSettings", {
    summary: "Obtener configuración actual del asistente",
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      return getSettings(ctx, companyId);
    },
  });
}
