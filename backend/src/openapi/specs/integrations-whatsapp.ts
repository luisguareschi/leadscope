import { z } from "zod";
import {
  companyNameSchema,
  editableConfigSchema,
  MAX_INSTRUCTIONS_CHARS,
} from "../../companies/editable-config.js";
import { MAX_HISTORY_CHARS } from "../../features/assistant-test/run-test-turn.controller.js";
import { MAX_SUMMARY_CHARS } from "../../engine/turn.js";
import {
  errorResponseSchema,
  hubspotSettingsSchema,
  integrationCheckResultSchema,
  intentSchema,
  threadStateSchema,
} from "../shared-schemas.js";
import type { EndpointSpec } from "../types.js";

const whatsappConnectionCheckResponseSchema =
  integrationCheckResultSchema.extend({
    webhookPath: z.string(),
  });

const whatsappHistorySyncResponseSchema = z.object({
  conversationsFound: z.number().int(),
  threadsCreated: z.number().int(),
  threadsUpdated: z.number().int(),
  messagesImported: z.number().int(),
  messagesSkipped: z.number().int(),
  pagesFetched: z.number().int(),
  truncated: z.boolean(),
  rateLimited: z.boolean(),
});

const whatsappTemplateSchema = z.object({
  name: z.string(),
  language: z.string(),
  status: z.string(),
  category: z.string(),
  headerText: z.string().nullable(),
  bodyText: z.string(),
  footerText: z.string().nullable(),
  variables: z.array(
    z.object({
      key: z.string(),
      named: z.boolean(),
      example: z.string().nullable(),
    }),
  ),
  unsupportedReason: z.string().nullable(),
});

const hubspotCheckResponseSchema = integrationCheckResultSchema.extend({
  account: z
    .object({
      portalId: z.string(),
      uiDomain: z.string(),
    })
    .nullable(),
});

const formsCheckResponseSchema = integrationCheckResultSchema.extend({
  formLeadPath: z.string(),
});

const testLeadSchema = z.strictObject({
  state: threadStateSchema,
  stage: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[a-zA-Z][a-zA-Z0-9_]*$/),
  collected: z.record(z.string().max(64), z.string().max(MAX_HISTORY_CHARS)),
  callTime: z.string().max(MAX_HISTORY_CHARS).nullable(),
  summary: z.string().max(MAX_SUMMARY_CHARS).nullable(),
});

const testTurnRequestSchema = z.strictObject({
  messages: z
    .array(
      z.strictObject({
        role: z.enum(["lead", "assistant"]),
        body: z.string().max(4096),
      }),
    )
    .min(1)
    .max(200)
    .meta({
      description:
        'Historial del chat de prueba; el último mensaje debe tener `role: "lead"` y texto no vacío.',
    }),
  lead: testLeadSchema.optional(),
  leadName: z.string().max(80).nullable().optional(),
  draft: z
    .strictObject({
      companyName: companyNameSchema.optional(),
      config: editableConfigSchema.optional(),
      instructions: z.string().max(MAX_INSTRUCTIONS_CHARS).optional(),
    })
    .optional()
    .meta({
      description:
        "Borrador sin guardar para probar cambios antes de publicarlos.",
    }),
});

const testTurnResponseSchema = z.object({
  reply: z.string(),
  replies: z.array(z.string()),
  modelReply: z.string().nullable(),
  sentFiles: z.array(
    z.object({
      id: z.string(),
      path: z.string(),
      format: z.string(),
    }),
  ),
  sentFilesAfterIndex: z.number().int(),
  lead: testLeadSchema,
  model: z
    .object({
      intent: intentSchema,
      callNow: z.boolean(),
      needsHuman: z.boolean(),
      forbiddenTopic: z.string().nullable(),
    })
    .nullable(),
  stoppedReason: z.string().nullable(),
  usage: z
    .object({
      model: z.string(),
      inputTokens: z.number().int(),
      outputTokens: z.number().int(),
      latencyMs: z.number().int(),
    })
    .nullable(),
});

export const integrationsWhatsappSpecs: readonly EndpointSpec[] = [
  {
    method: "get",
    path: "/internal/whatsapp/connection-check",
    tag: "WhatsApp",
    summary: "Verificar conexión de WhatsApp (Kapso)",
    description:
      "Comprueba las credenciales locales y consulta a Kapso la salud del número conectado y la configuración del webhook v2.",
    auth: "companyAccess",
    responses: {
      200: {
        description: "Resultado de las comprobaciones de conexión.",
        schema: whatsappConnectionCheckResponseSchema,
      },
    },
  },
  {
    method: "post",
    path: "/internal/whatsapp/sync-history",
    tag: "WhatsApp",
    summary: "Sincronizar historial de WhatsApp desde Kapso",
    description:
      "Importa conversaciones de los últimos 14 días desde la API de mensajes de Kapso. Los hilos nuevos quedan pausados y no disparan respuestas ni escrituras en HubSpot.",
    auth: "companyAccess",
    responses: {
      200: {
        description: "Resumen de la sincronización completada.",
        schema: whatsappHistorySyncResponseSchema,
      },
      400: {
        description:
          "Falta configurar Kapso o Kapso rechazó la clave / número.",
        schema: errorResponseSchema,
      },
      429: {
        description: "Kapso aplicó límite de velocidad durante la lectura.",
        schema: errorResponseSchema,
      },
      502: {
        description: "Error de comunicación con Kapso.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "get",
    path: "/internal/whatsapp/templates",
    tag: "WhatsApp",
    summary: "Listar plantillas de WhatsApp",
    description:
      "Devuelve las plantillas aprobadas del número conectado en Kapso (o todas si `includeAll=true`).",
    auth: "companyAccess",
    query: z.object({
      includeAll: z.enum(["true", "false"]).optional().meta({
        description:
          "Si es `true`, incluye plantillas en otros estados además de `APPROVED`.",
      }),
    }),
    responses: {
      200: {
        description: "Listado de plantillas disponibles.",
        schema: z.object({
          templates: z.array(whatsappTemplateSchema),
        }),
      },
      429: {
        description: "Kapso aplicó límite de velocidad.",
        schema: errorResponseSchema,
      },
      502: {
        description: "No se pudieron obtener las plantillas desde Kapso.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "put",
    path: "/internal/integrations/hubspot",
    tag: "Integrations",
    summary: "Activar o desactivar HubSpot",
    description:
      "Controla si la empresa sincroniza leads con HubSpot. Al desactivarlo se descartan las escrituras pendientes en cola.",
    auth: "companyAccess",
    body: {
      schema: z.strictObject({ enabled: z.boolean() }),
    },
    responses: {
      200: {
        description: "Estado actualizado de la integración con HubSpot.",
        schema: z.object({ hubspot: hubspotSettingsSchema }),
      },
    },
  },
  {
    method: "post",
    path: "/internal/integrations/hubspot/check",
    tag: "Integrations",
    summary: "Probar conexión con HubSpot",
    description:
      "Verifica el token, los permisos requeridos y la propiedad de transcripción en HubSpot; guarda `portalId` y `uiDomain` cuando el token es válido.",
    auth: "companyAccess",
    responses: {
      200: {
        description: "Resultado de la verificación de HubSpot.",
        schema: hubspotCheckResponseSchema,
      },
    },
  },
  {
    method: "post",
    path: "/internal/integrations/anthropic/check",
    tag: "Integrations",
    summary: "Probar conexión con Anthropic",
    description:
      "Comprueba la clave API de Anthropic y la disponibilidad del modelo configurado sin realizar llamadas de generación pagas.",
    auth: "companyAccess",
    responses: {
      200: {
        description: "Resultado de la verificación de Anthropic.",
        schema: integrationCheckResultSchema,
      },
    },
  },
  {
    method: "post",
    path: "/internal/integrations/forms/check",
    tag: "Integrations",
    summary: "Probar configuración de formularios",
    description:
      "Verifica que el secreto de formularios esté guardado y que la plantilla de bienvenida configurada exista y esté aprobada.",
    auth: "companyAccess",
    responses: {
      200: {
        description: "Resultado de la verificación de formularios.",
        schema: formsCheckResponseSchema,
      },
    },
  },
  {
    method: "post",
    path: "/internal/assistant-test/turn",
    tag: "Assistant Test",
    summary: "Ejecutar un turno de prueba del asistente",
    description:
      "Simula un turno completo usando el mismo motor y prompt de WhatsApp (con la configuración guardada o un borrador). No crea hilos ni envía mensajes externos; solo registra uso de Anthropic.",
    auth: "companyAccess",
    body: {
      schema: testTurnRequestSchema,
    },
    responses: {
      200: {
        description: "Respuesta simulada, estado del lead y métricas de uso.",
        schema: testTurnResponseSchema,
      },
      409: {
        description: "Falta configurar la clave de Anthropic.",
        schema: errorResponseSchema,
      },
    },
  },
];
