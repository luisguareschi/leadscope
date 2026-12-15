import type { AppContext } from "../../context.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { archiveOperator } from "./archive-operator.service.js";
import { operatorParamsSchema } from "./operator-params.js";

export function archiveOperatorController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("archiveOperator", {
    summary: "Archivar operador",
    params: operatorParamsSchema,
    handler: async (req) => {
      const { companyId, operatorId } = parseInput(
        operatorParamsSchema,
        req.params,
      );
      return { operator: await archiveOperator(ctx, companyId, operatorId) };
    },
  });
}
