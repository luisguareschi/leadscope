import type { RequestHandler } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { parseInput } from "../../http/validate.js";
import { MAX_TEMPLATE_PARAMETER_CHARS } from "../../integrations/whatsapp/templates.js";
import { sendManualTemplate } from "./send-template.service.js";
import { threadParamsSchema } from "./thread-params.js";

const bodySchema = z.strictObject({
  name: z.string().trim().min(1).max(512),
  language: z.string().trim().min(1).max(32),
  parameters: z
    .array(z.string().max(MAX_TEMPLATE_PARAMETER_CHARS))
    .max(20)
    .optional(),
});

export function sendTemplateController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const access = companyAccessOf(req);
    const { id } = parseInput(threadParamsSchema, req.params);
    const input = parseInput(bodySchema, req.body ?? {});
    res.status(201).json(await sendManualTemplate(ctx, access, id, input));
  };
}
