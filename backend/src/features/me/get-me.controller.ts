import type { AppContext } from "../../context.js";
import { resolveCompanyAccess } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { sessionOf } from "../../http/require-session.js";
import { getMe } from "./get-me.service.js";

export function getMeController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("getMe", {
    summary: "Obtener sesión actual, empresa activa y permisos",
    handler: async (req) =>
      getMe(ctx, sessionOf(req), await resolveCompanyAccess(ctx, req)),
  });
}
