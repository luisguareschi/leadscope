import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { restoreSettingsVersion } from "./restore-settings-version.service.js";
import { versionParamsSchema } from "./settings-params.js";

export function restoreSettingsVersionController(
  ctx: AppContext,
): RequestHandler {
  return defineEndpoint("restoreSettingsVersion", {
    summary: "Restaurar una versión guardada de la configuración",
    params: versionParamsSchema,
    handler: async (req) => {
      const { id } = parseInput(versionParamsSchema, req.params);
      return restoreSettingsVersion(ctx, companyAccessOf(req), id);
    },
  });
}
