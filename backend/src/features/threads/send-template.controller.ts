import type { RequestHandler } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { parseInput } from "../../http/validate.js";
import { sendManualTemplate } from "./send-template.service.js";
import { threadParamsSchema } from "./thread-params.js";

const bodySchema = z.strictObject({
  name: z.string().trim().min(1).max(512),
  language: z.string().trim().min(1).max(32),
  // Loose DoS caps so `buildTemplateBodyParameters` enforces Meta's 1,024-char limit after sanitization.
  parameters: z.array(z.string().max(4096)).max(100).optional(),
});

export function sendTemplateController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const access = companyAccessOf(req);
    const { id } = parseInput(threadParamsSchema, req.params);
    const input = parseInput(bodySchema, req.body ?? {});
    res.status(201).json(await sendManualTemplate(ctx, access, id, input));
  };
}
