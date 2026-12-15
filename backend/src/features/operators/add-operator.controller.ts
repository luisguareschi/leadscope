import type { AppContext } from "../../context.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { panelOriginFor } from "../../http/panel-origin.js";
import { parseInput } from "../../http/validate.js";
import { addOperator } from "./add-operator.service.js";
import {
  addOperatorBodySchema,
  companyOperatorsParamsSchema,
} from "./operator-params.js";

export function addOperatorController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("addOperator", {
    summary: "Agregar e invitar operador a una empresa",
    params: companyOperatorsParamsSchema,
    body: addOperatorBodySchema,
    status: 201,
    handler: async (req) => {
      const { companyId } = parseInput(
        companyOperatorsParamsSchema,
        req.params,
      );
      const { email } = parseInput(addOperatorBodySchema, req.body);
      const panelOrigin = panelOriginFor(ctx.env, req);
      return addOperator(ctx, companyId, email, panelOrigin);
    },
  });
}
