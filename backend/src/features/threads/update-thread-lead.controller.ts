import type { RequestHandler } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { parseInput } from "../../http/validate.js";
import { threadParamsSchema } from "./thread-params.js";
import { updateThreadLead } from "./update-thread-lead.service.js";

/** Trimmed; an empty value clears the field (null). */
const clearable = <T extends z.ZodType<string>>(schema: T) =>
  z.union([schema, z.null()]).transform((value) => value || null);

const bodySchema = z.strictObject({
  name: clearable(z.string().trim().max(160)).optional(),
  email: clearable(
    z
      .string()
      .trim()
      .max(254)
      .pipe(z.union([z.literal(""), z.email({ error: "Email inválido" })])),
  ).optional(),
  callTime: clearable(z.string().trim().max(200)).optional(),
  collected: z
    .record(z.string().min(1).max(64), clearable(z.string().trim().max(500)))
    .optional(),
});

export function updateThreadLeadController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const { companyId } = companyAccessOf(req);
    const { id } = parseInput(threadParamsSchema, req.params);
    const input = parseInput(bodySchema, req.body ?? {});
    res.json(await updateThreadLead(ctx, companyId, id, input));
  };
}
