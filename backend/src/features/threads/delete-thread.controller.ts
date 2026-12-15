import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { deleteThread } from "./delete-thread.service.js";
import { threadParamsSchema } from "./thread-params.js";

export function deleteThreadController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("deleteThread", {
    summary: "Eliminar una conversación",
    params: threadParamsSchema,
    status: 204,
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      const { id } = parseInput(threadParamsSchema, req.params);
      await deleteThread(ctx, companyId, id);
    },
  });
}
