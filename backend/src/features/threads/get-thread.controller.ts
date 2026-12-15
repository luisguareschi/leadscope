import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { getThread } from "./get-thread.service.js";
import { threadParamsSchema } from "./thread-params.js";

export function getThreadController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("getThread", {
    summary: "Obtener detalle de una conversación",
    params: threadParamsSchema,
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      const { id } = parseInput(threadParamsSchema, req.params);
      return getThread(ctx, companyId, id);
    },
  });
}
