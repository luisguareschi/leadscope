import type { RequestHandler } from "express";
import { parseSettingsInput } from "../../companies/editable-config.js";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint } from "../../http/endpoint.js";
import { updateConfigBodySchema } from "./settings-params.js";
import { updateConfig } from "./update-config.service.js";

export function updateConfigController(ctx: AppContext): RequestHandler {
  return defineEndpoint("updateSettingsConfig", {
    summary: "Actualizar configuración del asistente",
    body: updateConfigBodySchema,
    handler: async (req) => {
      const { companyName, whatsappPhoneNumberId, ...config } =
        parseSettingsInput(updateConfigBodySchema, req.body);
      return updateConfig(ctx, companyAccessOf(req), config, {
        companyName,
        whatsappPhoneNumberId,
      });
    },
  });
}
