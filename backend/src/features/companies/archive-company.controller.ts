import type { AppContext } from "../../context.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { archiveCompany } from "./archive-company.service.js";
import { companyParamsSchema } from "./company-params.js";

export function archiveCompanyController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("archiveCompany", {
    summary: "Archivar empresa",
    params: companyParamsSchema,
    handler: async (req) => {
      const { companyId } = parseInput(companyParamsSchema, req.params);
      return { company: await archiveCompany(ctx, companyId) };
    },
  });
}
