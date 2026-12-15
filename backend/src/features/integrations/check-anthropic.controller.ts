import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint } from "../../http/endpoint.js";
import { checkAnthropicConnection } from "./check-anthropic.service.js";

export function checkAnthropicController(ctx: AppContext): RequestHandler {
  return defineEndpoint("checkAnthropicConnection", {
    summary: "Probar la conexión con Anthropic",
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      return checkAnthropicConnection(ctx, companyId);
    },
  });
}
