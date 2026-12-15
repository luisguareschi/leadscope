import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { getThreadsSummary } from "./get-threads-summary.service.js";

export function getThreadsSummaryController(
  ctx: AppContext,
): DocumentedHandler {
  return defineEndpoint("getThreadsSummary", {
    summary: "Obtener resumen de conversaciones por estado",
    handler: async (req) => {
      const { companyId, operatorId } = companyAccessOf(req);
      return getThreadsSummary(ctx, companyId, operatorId);
    },
  });
}
