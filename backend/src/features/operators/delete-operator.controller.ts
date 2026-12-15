import type { AppContext } from "../../context.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { deleteOperator } from "./delete-operator.service.js";
import { operatorParamsSchema } from "./operator-params.js";

export function deleteOperatorController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("deleteOperator", {
    summary: "Eliminar operador de forma permanente",
    params: operatorParamsSchema,
    handler: async (req) => {
      const { companyId, operatorId } = parseInput(
        operatorParamsSchema,
        req.params,
      );
      return deleteOperator(ctx, companyId, operatorId);
    },
  });
}
