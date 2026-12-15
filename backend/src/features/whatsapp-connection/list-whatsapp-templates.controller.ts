import type { RequestHandler } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { listWhatsappTemplates } from "./list-whatsapp-templates.service.js";

const querySchema = z.object({
  includeAll: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
});

export function listWhatsappTemplatesController(
  ctx: AppContext,
): RequestHandler {
  return defineEndpoint("listWhatsappTemplates", {
    summary: "Listar plantillas de WhatsApp disponibles en Kapso",
    query: querySchema,
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      const { includeAll } = parseInput(querySchema, req.query ?? {});
      return {
        templates: await listWhatsappTemplates(ctx, companyId, { includeAll }),
      };
    },
  });
}
