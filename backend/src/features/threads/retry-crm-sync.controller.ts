import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { retryCrmSync } from "./retry-crm-sync.service.js";
import { threadParamsSchema } from "./thread-params.js";

export function retryCrmSyncController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("retryThreadCrmSync", {
    summary: "Reintentar sincronización de la conversación con HubSpot",
    params: threadParamsSchema,
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      const { id } = parseInput(threadParamsSchema, req.params);
      return { thread: await retryCrmSync(ctx, companyId, id) };
    },
  });
}
