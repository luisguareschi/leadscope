import type { RequestHandler } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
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
  return async (req, res) => {
    const { companyId } = companyAccessOf(req);
    const { includeAll } = parseInput(querySchema, req.query ?? {});
    res.json({
      templates: await listWhatsappTemplates(ctx, companyId, { includeAll }),
    });
  };
}
