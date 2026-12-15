import type { AppContext } from "../../context.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import {
  companyParamsSchema,
  deleteCompanyBodySchema,
} from "./company-params.js";
import { deleteCompany } from "./delete-company.service.js";

export function deleteCompanyController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("deleteCompany", {
    summary: "Eliminar empresa de forma permanente",
    params: companyParamsSchema,
    body: deleteCompanyBodySchema,
    handler: async (req) => {
      const { companyId } = parseInput(companyParamsSchema, req.params);
      const { confirmSlug } = parseInput(
        deleteCompanyBodySchema,
        req.body ?? {},
      );
      return deleteCompany(ctx, companyId, confirmSlug);
    },
  });
}
