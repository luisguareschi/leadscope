import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint } from "../../http/endpoint.js";
import { checkHubspotConnection } from "./check-hubspot.service.js";

export function checkHubspotController(ctx: AppContext): RequestHandler {
  return defineEndpoint("checkHubspotConnection", {
    summary: "Probar la conexión con HubSpot",
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      return checkHubspotConnection(ctx, companyId);
    },
  });
}
