import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint } from "../../http/endpoint.js";
import { getSettingsOptions } from "./get-settings-options.service.js";

export function getSettingsOptionsController(ctx: AppContext): RequestHandler {
  return defineEndpoint("getSettingsOptions", {
    summary: "Obtener opciones y catálogos disponibles de configuración",
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      return getSettingsOptions(ctx, companyId);
    },
  });
}
