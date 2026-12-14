import { z } from "zod";
import {
  pushPreferencesPatchSchema,
  pushPreferencesSchema,
} from "../../integrations/push/push-preferences.js";
import { errorResponseSchema, isoDateTimeSchema } from "../shared-schemas.js";
import type { EndpointSpec } from "../types.js";

const meResponseSchema = z.object({
  operator: z.object({ email: z.string() }).nullable(),
  company: z
    .object({
      id: z.string(),
      name: z.string(),
      slug: z.string(),
      assistantPaused: z.boolean(),
      assistantPausedAt: isoDateTimeSchema.nullable(),
      assistantPausedByEmail: z.string().nullable(),
    })
    .nullable(),
  companies: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      slug: z.string(),
      assistantPaused: z.boolean(),
    }),
  ),
  platformAdmin: z.boolean(),
  supportAccess: z.boolean(),
});

const pushStatusResponseSchema = z.object({
  configured: z.boolean(),
  canSubscribe: z.boolean(),
  vapidPublicKey: z.string().nullable(),
  subscriptionCount: z.number().int(),
  subscribedOnThisDevice: z.boolean(),
  preferences: pushPreferencesSchema.nullable(),
  companyName: z.string().nullable(),
});

const upsertPushSubscriptionBodySchema = z.object({
  endpoint: z.string().trim().max(2048).meta({
    description:
      "URL HTTPS del servicio Web Push (googleapis.com, push.apple.com, mozilla, windows, samsung u opera).",
  }),
  keys: z.object({
    p256dh: z.string().trim().min(1).max(512),
    auth: z.string().trim().min(1).max(512),
  }),
  userAgent: z.string().trim().max(300).optional(),
});

const deletePushSubscriptionEndpointSchema = z.object({
  endpoint: z.string().trim().min(1).max(2048).meta({
    description: "Endpoint de la suscripción Web Push a eliminar.",
  }),
});

const pushDeliverySummarySchema = z.object({
  sent: z.number().int(),
  failed: z.number().int(),
  removed: z.number().int(),
});

export const mePushSpecs: readonly EndpointSpec[] = [
  {
    method: "get",
    path: "/internal/me",
    tag: "Session",
    summary: "Obtener sesión actual y empresas activas",
    description:
      "Devuelve el operador autenticado, la empresa activa (según `X-Company-Id` o la membresía más antigua), las empresas disponibles para el selector y si es administrador de plataforma o está en acceso de soporte.",
    auth: "bearerSession",
    responses: {
      200: {
        description: "Información de la sesión actual.",
        schema: meResponseSchema,
      },
    },
  },
  {
    method: "get",
    path: "/internal/push/status",
    tag: "Push",
    summary: "Consultar estado de notificaciones push",
    description:
      "Devuelve si Web Push está configurado, la clave pública VAPID, las suscripciones del usuario y las preferencias de la empresa activa.",
    auth: "bearerSession",
    query: z.object({
      endpoint: z.string().optional().meta({
        description:
          "Endpoint del navegador actual para verificar si este dispositivo ya está suscrito.",
      }),
    }),
    responses: {
      200: {
        description: "Estado actual de notificaciones push.",
        schema: pushStatusResponseSchema,
      },
    },
  },
  {
    method: "post",
    path: "/internal/push/subscriptions",
    tag: "Push",
    summary: "Registrar o actualizar suscripción push",
    description:
      "Guarda la suscripción Web Push del dispositivo actual para el operador autenticado (hasta 20 dispositivos activos).",
    auth: "bearerSession",
    body: {
      schema: upsertPushSubscriptionBodySchema,
      description: "Datos de la suscripción generada por PushManager.",
    },
    responses: {
      200: {
        description: "Suscripción guardada.",
        schema: z.object({
          ok: z.literal(true),
          subscriptionCount: z.number().int(),
        }),
      },
    },
  },
  {
    method: "delete",
    path: "/internal/push/subscriptions",
    tag: "Push",
    summary: "Eliminar suscripción push del dispositivo",
    description:
      "Elimina la suscripción indicada del usuario actual. El `endpoint` puede enviarse en el cuerpo JSON o como query param.",
    auth: "bearerSession",
    query: z.object({
      endpoint: z.string().optional().meta({
        description: "Endpoint de la suscripción si no se envía en el cuerpo.",
      }),
    }),
    body: {
      schema: deletePushSubscriptionEndpointSchema,
      required: false,
      description: "Objeto JSON con el endpoint a eliminar.",
    },
    responses: {
      200: {
        description: "Resultado de la eliminación.",
        schema: z.object({
          ok: z.literal(true),
          removed: z.number().int(),
        }),
      },
    },
  },
  {
    method: "patch",
    path: "/internal/push/preferences",
    tag: "Push",
    summary: "Actualizar preferencias de notificaciones push",
    description:
      "Actualiza qué eventos generan notificaciones push para el operador en la empresa activa.",
    auth: "bearerSession",
    body: {
      schema: pushPreferencesPatchSchema,
      description: "Campos de preferencias a modificar.",
    },
    responses: {
      200: {
        description: "Preferencias actualizadas.",
        schema: z.object({ preferences: pushPreferencesSchema }),
      },
    },
  },
  {
    method: "post",
    path: "/internal/push/test",
    tag: "Push",
    summary: "Enviar notificación push de prueba",
    description:
      "Envía una notificación de prueba al dispositivo indicado o a todas las suscripciones del operador.",
    auth: "bearerSession",
    body: {
      schema: z.object({
        endpoint: z.string().trim().min(1).max(2048).optional(),
      }),
      required: false,
      description:
        "Endpoint opcional para restringir el envío a un dispositivo.",
    },
    responses: {
      200: {
        description: "Resumen de entrega de la notificación de prueba.",
        schema: pushDeliverySummarySchema,
      },
      503: {
        description:
          "Las notificaciones push no están configuradas en el servidor.",
        schema: errorResponseSchema,
      },
    },
  },
];
