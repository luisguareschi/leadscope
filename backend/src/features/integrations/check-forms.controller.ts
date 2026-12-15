import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint } from "../../http/endpoint.js";
import { checkFormsConnection } from "./check-forms.service.js";

export function checkFormsController(ctx: AppContext): RequestHandler {
  return defineEndpoint("checkFormsConnection", {
    summary: "Comprobar la configuración de formularios entrantes",
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      return checkFormsConnection(ctx, companyId);
    },
  });
}
