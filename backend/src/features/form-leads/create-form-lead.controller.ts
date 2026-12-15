import { z } from "zod";
import type { AppContext } from "../../context.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { createFormLead, formLeadSchema } from "./create-form-lead.service.js";

const paramsSchema = z.object({ companySlug: z.string().min(1).max(64) });

export function createFormLeadController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("createFormLead", {
    summary: "Registrar lead desde formulario externo o CRM",
    params: paramsSchema,
    body: formLeadSchema,
    handler: async (req) => {
      const { companySlug } = parseInput(paramsSchema, req.params);
      const bearer = req.header("authorization")?.replace(/^Bearer\s+/i, "");
      return createFormLead(ctx, {
        companySlug,
        secret: req.header("x-leadscope-secret") ?? bearer,
        body: req.body,
      });
    },
  });
}
