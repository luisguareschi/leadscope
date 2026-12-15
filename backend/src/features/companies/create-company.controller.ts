import type { AppContext } from "../../context.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { panelOriginFor } from "../../http/panel-origin.js";
import { sessionOf } from "../../http/require-session.js";
import { parseInput } from "../../http/validate.js";
import { createCompanyBodySchema } from "./company-params.js";
import { createCompany } from "./create-company.service.js";

export function createCompanyController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("createCompany", {
    summary: "Crear empresa y su primer operador",
    body: createCompanyBodySchema,
    status: 201,
    handler: async (req) => {
      const input = parseInput(createCompanyBodySchema, req.body);
      const panelOrigin = panelOriginFor(ctx.env, req);
      return createCompany(
        ctx,
        input,
        sessionOf(req).sessionEmail,
        panelOrigin,
      );
    },
  });
}
