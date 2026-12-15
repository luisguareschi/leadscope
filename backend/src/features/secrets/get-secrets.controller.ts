import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint } from "../../http/endpoint.js";
import { getSecrets } from "./get-secrets.service.js";

export function getSecretsController(ctx: AppContext): RequestHandler {
  return defineEndpoint("getSecrets", {
    summary: "Listar estado de los secretos de la empresa",
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      return getSecrets(ctx, companyId);
    },
  });
}
