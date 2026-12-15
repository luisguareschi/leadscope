import { z } from "zod";
import type { AppContext } from "../../context.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { sessionOf } from "../../http/require-session.js";
import { parseInput } from "../../http/validate.js";
import { companyParamsSchema } from "./company-params.js";
import { setCompanyAssistantPaused } from "./set-company-assistant-paused.service.js";

const bodySchema = z.strictObject({ paused: z.boolean() });

export function setCompanyAssistantPausedController(
  ctx: AppContext,
): DocumentedHandler {
  return defineEndpoint("setCompanyAssistantPaused", {
    summary: "Pausar o reanudar el asistente de una empresa",
    params: companyParamsSchema,
    body: bodySchema,
    handler: async (req) => {
      const { companyId } = parseInput(companyParamsSchema, req.params);
      const { paused } = parseInput(bodySchema, req.body);
      const actorEmail = sessionOf(req).sessionEmail;
      return {
        company: await setCompanyAssistantPaused(
          ctx,
          companyId,
          paused,
          actorEmail,
        ),
      };
    },
  });
}
