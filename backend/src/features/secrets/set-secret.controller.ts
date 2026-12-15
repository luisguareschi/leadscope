import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { badRequest } from "../../lib/http-error.js";
import {
  isCompanySecretName,
  secretParamsSchema,
  setSecretBodySchema,
} from "./secret-params.js";
import { setSecret } from "./set-secret.service.js";

export function setSecretController(ctx: AppContext): RequestHandler {
  return defineEndpoint("setSecret", {
    summary: "Guardar o actualizar un secreto de la empresa",
    params: secretParamsSchema,
    body: setSecretBodySchema,
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      const { name } = parseInput(secretParamsSchema, req.params);
      if (!isCompanySecretName(name))
        throw badRequest("Secreto desconocido.", "invalid_input");
      const { value } = parseInput(setSecretBodySchema, req.body);
      return { secret: await setSecret(ctx, companyId, name, value) };
    },
  });
}
