import type { AppContext } from "../../context.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { listCompaniesQuerySchema } from "./company-params.js";
import { listCompanies } from "./list-companies.service.js";

export function listCompaniesController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("listCompanies", {
    summary: "Listar empresas",
    query: listCompaniesQuerySchema,
    handler: async (req) => {
      const { status } = parseInput(listCompaniesQuerySchema, req.query);
      return { companies: await listCompanies(ctx, status) };
    },
  });
}
