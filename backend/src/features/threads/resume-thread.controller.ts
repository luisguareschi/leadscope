import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { resumeThread } from "./resume-thread.service.js";
import { threadParamsSchema } from "./thread-params.js";

export function resumeThreadController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("resumeThread", {
    summary: "Reanudar el asistente en una conversación",
    params: threadParamsSchema,
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      const { id } = parseInput(threadParamsSchema, req.params);
      return { thread: await resumeThread(ctx, companyId, id) };
    },
  });
}
