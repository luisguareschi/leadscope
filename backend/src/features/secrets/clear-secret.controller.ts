import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { badRequest } from "../../lib/http-error.js";
import { clearSecret } from "./clear-secret.service.js";
import { isCompanySecretName, secretParamsSchema } from "./secret-params.js";

export function clearSecretController(ctx: AppContext): RequestHandler {
  return defineEndpoint("clearSecret", {
    summary: "Eliminar un secreto configurado de la empresa",
    params: secretParamsSchema,
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      const { name } = parseInput(secretParamsSchema, req.params);
      if (!isCompanySecretName(name))
        throw badRequest("Secreto desconocido.", "invalid_input");
      return { secret: await clearSecret(ctx, companyId, name) };
    },
  });
}
