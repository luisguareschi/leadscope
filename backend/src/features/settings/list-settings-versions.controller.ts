import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint } from "../../http/endpoint.js";
import { listSettingsVersions } from "./list-settings-versions.service.js";

export function listSettingsVersionsController(
  ctx: AppContext,
): RequestHandler {
  return defineEndpoint("listSettingsVersions", {
    summary: "Listar historial de versiones de configuración",
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      return listSettingsVersions(ctx, companyId);
    },
  });
}
