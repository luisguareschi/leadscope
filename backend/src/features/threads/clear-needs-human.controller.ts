import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { clearNeedsHuman } from "./clear-needs-human.service.js";
import { threadParamsSchema } from "./thread-params.js";

export function clearNeedsHumanController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("clearThreadNeedsHuman", {
    summary: "Quitar aviso de atención humana en una conversación",
    params: threadParamsSchema,
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      const { id } = parseInput(threadParamsSchema, req.params);
      return { thread: await clearNeedsHuman(ctx, companyId, id) };
    },
  });
}
