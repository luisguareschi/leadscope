import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint } from "../../http/endpoint.js";
import { getPromptPreview } from "./get-prompt-preview.service.js";

export function getPromptPreviewController(ctx: AppContext): RequestHandler {
  return defineEndpoint("getSettingsPromptPreview", {
    summary: "Obtener vista previa del prompt del sistema",
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      return getPromptPreview(ctx, companyId);
    },
  });
}
