import { z } from "zod";
import type { AppContext } from "../../context.js";
import { resolveCompanyAccess } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { sessionOf } from "../../http/require-session.js";
import {
  deletePushSubscription,
  endpointBodySchema,
  getPushStatus,
  pushPreferencesPatchSchema,
  sendTestPush,
  testPushSchema,
  updatePushPreferences,
  upsertPushSubscription,
  upsertSubscriptionSchema,
} from "./push.service.js";

const getPushStatusQuerySchema = z.object({
  endpoint: z.string().optional(),
});

const deletePushSubscriptionQuerySchema = z.object({
  endpoint: z.string().trim().min(1).max(2048).optional(),
});

export function getPushStatusController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("getPushStatus", {
    summary: "Consultar estado de notificaciones push y preferencias",
    query: getPushStatusQuerySchema,
    handler: async (req) => {
      const endpoint =
        typeof req.query.endpoint === "string" ? req.query.endpoint : undefined;
      return getPushStatus(
        ctx,
        sessionOf(req),
        await resolveCompanyAccess(ctx, req),
        endpoint,
      );
    },
  });
}

export function upsertPushSubscriptionController(
  ctx: AppContext,
): DocumentedHandler {
  return defineEndpoint("upsertPushSubscription", {
    summary: "Registrar o actualizar suscripción Web Push",
    body: upsertSubscriptionSchema,
    handler: async (req) =>
      upsertPushSubscription(ctx, sessionOf(req), req.body),
  });
}

export function deletePushSubscriptionController(
  ctx: AppContext,
): DocumentedHandler {
  return defineEndpoint("deletePushSubscription", {
    summary: "Eliminar suscripción Web Push",
    query: deletePushSubscriptionQuerySchema,
    body: endpointBodySchema,
    bodyRequired: false,
    handler: async (req) => {
      const input =
        req.body && typeof req.body === "object" && "endpoint" in req.body
          ? req.body
          : { endpoint: req.query.endpoint };
      return deletePushSubscription(ctx, sessionOf(req), input);
    },
  });
}

export function updatePushPreferencesController(
  ctx: AppContext,
): DocumentedHandler {
  return defineEndpoint("updatePushPreferences", {
    summary: "Actualizar preferencias de notificaciones push",
    body: pushPreferencesPatchSchema,
    handler: async (req) =>
      updatePushPreferences(
        ctx,
        await resolveCompanyAccess(ctx, req),
        req.body,
      ),
  });
}

export function sendTestPushController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("sendTestPush", {
    summary: "Enviar notificación push de prueba",
    body: testPushSchema,
    bodyRequired: false,
    handler: async (req) => sendTestPush(ctx, sessionOf(req), req.body),
  });
}
