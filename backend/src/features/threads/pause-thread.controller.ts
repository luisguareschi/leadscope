import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { pauseThread } from "./pause-thread.service.js";
import { threadParamsSchema } from "./thread-params.js";

export function pauseThreadController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("pauseThread", {
    summary: "Pausar el asistente en una conversación",
    params: threadParamsSchema,
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      const { id } = parseInput(threadParamsSchema, req.params);
      return { thread: await pauseThread(ctx, companyId, id) };
    },
  });
}
