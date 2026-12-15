import { z } from "zod";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { changeThreadStage } from "./change-stage.service.js";
import { threadParamsSchema } from "./thread-params.js";

const bodySchema = z.strictObject({
  stage: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[a-zA-Z][a-zA-Z0-9_]*$/, "Etapa no válida."),
});

export function changeStageController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("changeThreadStage", {
    summary: "Cambiar la etapa de una conversación",
    params: threadParamsSchema,
    body: bodySchema,
    handler: async (req) => {
      const access = companyAccessOf(req);
      const { id } = parseInput(threadParamsSchema, req.params);
      const { stage } = parseInput(bodySchema, req.body);
      return { thread: await changeThreadStage(ctx, access, id, stage) };
    },
  });
}
