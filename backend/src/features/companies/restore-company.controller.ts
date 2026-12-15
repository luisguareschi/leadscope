import type { AppContext } from "../../context.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { companyParamsSchema } from "./company-params.js";
import { restoreCompany } from "./restore-company.service.js";

export function restoreCompanyController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("restoreCompany", {
    summary: "Restaurar empresa archivada",
    params: companyParamsSchema,
    handler: async (req) => {
      const { companyId } = parseInput(companyParamsSchema, req.params);
      return { company: await restoreCompany(ctx, companyId) };
    },
  });
}
