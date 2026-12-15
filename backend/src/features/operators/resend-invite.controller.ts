import type { AppContext } from "../../context.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { panelOriginFor } from "../../http/panel-origin.js";
import { parseInput } from "../../http/validate.js";
import { operatorParamsSchema } from "./operator-params.js";
import { resendInvite } from "./resend-invite.service.js";

export function resendInviteController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("resendOperatorInvite", {
    summary: "Reenviar invitación o enlace de acceso al operador",
    params: operatorParamsSchema,
    handler: async (req) => {
      const { companyId, operatorId } = parseInput(
        operatorParamsSchema,
        req.params,
      );
      const panelOrigin = panelOriginFor(ctx.env, req);
      return resendInvite(ctx, companyId, operatorId, panelOrigin);
    },
  });
}
