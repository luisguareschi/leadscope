import type { RequestHandler } from "express";
import { parseSettingsInput } from "../../companies/editable-config.js";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint } from "../../http/endpoint.js";
import { updateInstructionsBodySchema } from "./settings-params.js";
import { updateInstructions } from "./update-instructions.service.js";

export function updateInstructionsController(ctx: AppContext): RequestHandler {
  return defineEndpoint("updateSettingsInstructions", {
    summary: "Actualizar instrucciones del asistente",
    body: updateInstructionsBodySchema,
    handler: async (req) => {
      const { instructions } = parseSettingsInput(
        updateInstructionsBodySchema,
        req.body,
      );
      return updateInstructions(ctx, companyAccessOf(req), instructions);
    },
  });
}
