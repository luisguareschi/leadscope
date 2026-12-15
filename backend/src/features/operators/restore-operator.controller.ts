import type { AppContext } from "../../context.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { operatorParamsSchema } from "./operator-params.js";
import { restoreOperator } from "./restore-operator.service.js";

export function restoreOperatorController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("restoreOperator", {
    summary: "Restaurar operador archivado",
    params: operatorParamsSchema,
    handler: async (req) => {
      const { companyId, operatorId } = parseInput(
        operatorParamsSchema,
        req.params,
      );
      return { operator: await restoreOperator(ctx, companyId, operatorId) };
    },
  });
}
