import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { takeThread } from "./take-thread.service.js";
import { threadParamsSchema } from "./thread-params.js";

export function takeThreadController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("takeThread", {
    summary: "Tomar una conversación y asignártela",
    params: threadParamsSchema,
    handler: async (req) => {
      const { companyId, operatorId } = companyAccessOf(req);
      const { id } = parseInput(threadParamsSchema, req.params);
      return { thread: await takeThread(ctx, companyId, id, operatorId) };
    },
  });
}
