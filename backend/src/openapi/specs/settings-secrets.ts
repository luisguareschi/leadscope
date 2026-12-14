import { z } from "zod";
import {
  updateConfigBodySchema,
  updateInstructionsBodySchema,
  versionParamsSchema,
} from "../../features/settings/settings-params.js";
import { setSecretBodySchema } from "../../features/secrets/secret-params.js";
import {
  assistantStatusSchema,
  errorResponseSchema,
  secretNameSchema,
  secretStatusSchema,
  settingsDtoSchema,
  settingsVersionDtoSchema,
} from "../shared-schemas.js";
import type { EndpointSpec } from "../types.js";

const secretParamsSpecSchema = z.object({
  name: secretNameSchema.meta({
    description: "Nombre del secreto de la empresa.",
  }),
});

const settingsSavedResponseSchema = z.object({
  changed: z.boolean(),
  settings: settingsDtoSchema,
});

const promptPreviewResponseSchema = z.object({
  model: z.string(),
  names: z.object({
    assistant: z.string(),
    company: z.string(),
  }),
  system: z.string(),
  turnContext: z.string(),
  tool: z.record(z.string(), z.unknown()),
  knowledge: z.object({
    files: z.number().int(),
    chars: z.number().int(),
    documents: z.array(
      z.object({
        path: z.string(),
        chars: z.number().int(),
      }),
    ),
  }),
});

const settingsOptionsResponseSchema = z.object({
  languages: z.array(z.object({ value: z.string(), label: z.string() })),
  timezones: z.array(z.object({ value: z.string(), label: z.string() })),
  countries: z.array(
    z.object({
      value: z.string(),
      label: z.string(),
      callingCode: z.string(),
    }),
  ),
  models: z.object({
    source: z.enum(["anthropic", "fallback"]),
    options: z.array(
      z.object({
        value: z.string(),
        label: z.string(),
        legacy: z.boolean(),
        supportsTemperature: z.boolean(),
      }),
    ),
  }),
});

export const settingsSecretsSpecs: readonly EndpointSpec[] = [
  {
    method: "get",
    path: "/internal/settings",
    tag: "Settings",
    summary: "Obtener configuración de la empresa",
    description:
      "Devuelve la configuración actual, instrucciones, estado del asistente y HubSpot, rutas de webhook, reglas de plataforma y versiones activas.",
    auth: "companyAccess",
    responses: {
      200: {
        description: "Configuración completa de la empresa.",
        schema: settingsDtoSchema,
      },
    },
  },
  {
    method: "put",
    path: "/internal/settings/config",
    tag: "Settings",
    summary: "Guardar configuración del asistente",
    description:
      "Guarda la configuración completa del asistente y opcionalmente `companyName` y `whatsappPhoneNumberId`, registrando una versión por cada parte modificada.",
    auth: "companyAccess",
    body: {
      schema: updateConfigBodySchema,
    },
    responses: {
      200: {
        description: "Resultado del guardado y configuración resultante.",
        schema: settingsSavedResponseSchema,
      },
      409: {
        description:
          "El `whatsappPhoneNumberId` ya está asignado a otra empresa.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "put",
    path: "/internal/settings/instructions",
    tag: "Settings",
    summary: "Guardar instrucciones en Markdown",
    description:
      "Actualiza las instrucciones del asistente de la empresa y conserva el texto anterior como versión.",
    auth: "companyAccess",
    body: {
      schema: updateInstructionsBodySchema,
    },
    responses: {
      200: {
        description: "Resultado del guardado y configuración resultante.",
        schema: settingsSavedResponseSchema,
      },
    },
  },
  {
    method: "put",
    path: "/internal/settings/assistant-paused",
    tag: "Settings",
    summary: "Pausar o reanudar el asistente en toda la empresa",
    description:
      "Activa o desactiva las respuestas automáticas por WhatsApp y bienvenidas de formularios para toda la empresa sin detener la recepción de mensajes ni las respuestas manuales.",
    auth: "companyAccess",
    body: {
      schema: z.strictObject({ paused: z.boolean() }),
    },
    responses: {
      200: {
        description: "Nuevo estado de pausa global del asistente.",
        schema: z.object({ assistant: assistantStatusSchema }),
      },
    },
  },
  {
    method: "get",
    path: "/internal/settings/versions",
    tag: "Settings",
    summary: "Listar historial de versiones de configuración",
    description:
      "Devuelve hasta las últimas 100 versiones guardadas (configuración, instrucciones, nombre de empresa y Phone number ID), más recientes primero.",
    auth: "companyAccess",
    responses: {
      200: {
        description: "Historial de versiones.",
        schema: z.object({
          versions: z.array(settingsVersionDtoSchema),
        }),
      },
    },
  },
  {
    method: "post",
    path: "/internal/settings/versions/{id}/restore",
    tag: "Settings",
    summary: "Restaurar una versión anterior de configuración",
    description:
      "Valida una versión histórica con las reglas actuales y la guarda como nueva versión activa.",
    auth: "companyAccess",
    params: versionParamsSchema,
    responses: {
      200: {
        description: "Versión restaurada y configuración resultante.",
        schema: settingsSavedResponseSchema,
      },
      404: {
        description: "Versión no encontrada.",
        schema: errorResponseSchema,
      },
      409: {
        description:
          "El número de WhatsApp de esa versión ya pertenece a otra empresa.",
        schema: errorResponseSchema,
      },
      422: {
        description:
          "La versión almacenada no cumple las reglas de validación actuales.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "get",
    path: "/internal/settings/prompt",
    tag: "Settings",
    summary: "Previsualizar el prompt del sistema",
    description:
      "Devuelve el system prompt, el contexto de turno inicial, el esquema de herramienta `submit_turn` y el detalle de archivos de conocimiento incluidos.",
    auth: "companyAccess",
    responses: {
      200: {
        description: "Vista previa del prompt generado.",
        schema: promptPreviewResponseSchema,
      },
    },
  },
  {
    method: "get",
    path: "/internal/settings/options",
    tag: "Settings",
    summary: "Obtener catálogos para configuración",
    description:
      "Devuelve idiomas, zonas horarias, países con prefijo telefónico y modelos Claude disponibles (desde Anthropic si hay clave configurada, o lista fija de respaldo).",
    auth: "companyAccess",
    responses: {
      200: {
        description:
          "Opciones disponibles para los selectores de configuración.",
        schema: settingsOptionsResponseSchema,
      },
    },
  },
  {
    method: "get",
    path: "/internal/secrets",
    tag: "Secrets",
    summary: "Consultar estado de claves cifradas",
    description:
      "Indica qué secretos están configurados y sus últimos 4 caracteres cuando corresponde. Nunca devuelve los valores en claro.",
    auth: "companyAccess",
    responses: {
      200: {
        description: "Estado de los secretos de la empresa.",
        schema: z.object({
          secrets: z.array(secretStatusSchema),
        }),
      },
    },
  },
  {
    method: "put",
    path: "/internal/secrets/{name}",
    tag: "Secrets",
    summary: "Guardar o reemplazar un secreto",
    description:
      "Guarda el valor cifrado de un secreto de la empresa. Un valor vacío es rechazado y no borra la clave existente.",
    auth: "companyAccess",
    params: secretParamsSpecSchema,
    body: {
      schema: setSecretBodySchema,
    },
    responses: {
      200: {
        description: "Estado actualizado del secreto.",
        schema: z.object({ secret: secretStatusSchema }),
      },
    },
  },
  {
    method: "delete",
    path: "/internal/secrets/{name}",
    tag: "Secrets",
    summary: "Eliminar un secreto",
    auth: "companyAccess",
    params: secretParamsSpecSchema,
    responses: {
      200: {
        description: "Estado del secreto tras eliminarlo.",
        schema: z.object({ secret: secretStatusSchema }),
      },
    },
  },
];
