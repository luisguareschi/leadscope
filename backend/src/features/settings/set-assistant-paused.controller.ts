import type { RequestHandler } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { setAssistantPaused } from "./set-assistant-paused.service.js";

const bodySchema = z.strictObject({ paused: z.boolean() });

export function setAssistantPausedController(ctx: AppContext): RequestHandler {
  return defineEndpoint("setAssistantPaused", {
    summary: "Pausar o reanudar las respuestas automáticas del asistente",
    body: bodySchema,
    handler: async (req) => {
      const { companyId, actorEmail } = companyAccessOf(req);
      const { paused } = parseInput(bodySchema, req.body);
      return {
        assistant: await setAssistantPaused(ctx, companyId, paused, actorEmail),
      };
    },
  });
}
