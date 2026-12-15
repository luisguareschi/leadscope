import { z } from "zod";
import type { AppContext } from "../../context.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { KAPSO_SIGNATURE_HEADER } from "../../integrations/whatsapp/kapso/kapso-signature.js";
import { KAPSO_EVENT_HEADER } from "../../integrations/whatsapp/kapso/kapso-webhook.js";
import { receiveKapsoWebhook } from "./receive-kapso-webhook.service.js";

const paramsSchema = z.object({ companySlug: z.string().min(1).max(64) });
const headersSchema = z.object({
  [KAPSO_EVENT_HEADER]: z.string().optional(),
});
const bodySchema = z.record(z.string(), z.unknown());

export function receiveKapsoWebhookController(
  ctx: AppContext,
): DocumentedHandler {
  return defineEndpoint("receiveKapsoWebhook", {
    summary: "Recibir eventos de webhook de WhatsApp desde Kapso",
    params: paramsSchema,
    headers: headersSchema,
    body: bodySchema,
    handler: async (req) => {
      const { companySlug } = parseInput(paramsSchema, req.params);
      const { threadIds } = await receiveKapsoWebhook(ctx, {
        companySlug,
        rawBody: Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0),
        signature: req.header(KAPSO_SIGNATURE_HEADER),
        event: req.header(KAPSO_EVENT_HEADER),
      });
      for (const threadId of threadIds) ctx.replies.schedule(threadId);
      return { ok: true };
    },
  });
}
