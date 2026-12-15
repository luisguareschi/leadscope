import type { AppContext } from "../../context.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { listOperators } from "./list-operators.service.js";
import { companyOperatorsParamsSchema } from "./operator-params.js";

export function listOperatorsController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("listOperators", {
    summary: "Listar operadores de una empresa",
    params: companyOperatorsParamsSchema,
    handler: async (req) => {
      const { companyId } = parseInput(
        companyOperatorsParamsSchema,
        req.params,
      );
      return { operators: await listOperators(ctx, companyId) };
    },
  });
}
