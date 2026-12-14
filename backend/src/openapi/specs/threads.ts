import { z } from "zod";
import {
  noteBodySchema,
  noteParamsSchema,
} from "../../features/threads/note-params.js";
import { MAX_MANUAL_MESSAGE_CHARS } from "../../features/threads/send-message.service.js";
import {
  ASSIGNEE_FILTERS,
  BOT_FILTERS,
} from "../../features/threads/thread-dto.js";
import { threadParamsSchema } from "../../features/threads/thread-params.js";
import {
  binaryFileSchema,
  collectedRowSchema,
  errorResponseSchema,
  messageDtoSchema,
  threadDtoSchema,
  threadNoteDtoSchema,
} from "../shared-schemas.js";
import type { EndpointSpec } from "../types.js";

const listThreadsQuerySchema = z.object({
  stage: z
    .string()
    .trim()
    .max(40)
    .regex(/^all$|^[a-zA-Z][a-zA-Z0-9_]*$/)
    .default("all")
    .meta({
      description: "Filtra por clave de etapa configurada o `all` para todas.",
    }),
  bot: z.enum(BOT_FILTERS).default("all").meta({
    description: "Estado del asistente en la conversación.",
  }),
  assignee: z.enum(ASSIGNEE_FILTERS).default("all").meta({
    description:
      "Filtra por asignación (`all`, `me` para el operador actual o `none` sin asignar).",
  }),
  search: z.string().max(100).optional().meta({
    description:
      "Busca por nombre, email, @username, BSUID o dígitos del teléfono.",
  }),
  cursor: z.string().max(64).optional().meta({
    description: "ID del último hilo recibido para paginar.",
  }),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const threadsSummaryResponseSchema = z.object({
  total: z.number().int(),
  stages: z.record(z.string(), z.number().int()),
  bot: z.object({
    active: z.number().int(),
    paused: z.number().int(),
    needs_human: z.number().int(),
  }),
  mine: z
    .object({
      all: z.number().int(),
      toContact: z.number().int(),
    })
    .nullable(),
  unassignedToContact: z.number().int(),
});

const assigneesResponseSchema = z.object({
  assignees: z.array(
    z.object({
      id: z.string(),
      email: z.string(),
      me: z.boolean(),
    }),
  ),
});

const getThreadResponseSchema = z.object({
  thread: threadDtoSchema,
  fields: z.array(collectedRowSchema),
  messages: z.array(messageDtoSchema),
  notes: z.array(threadNoteDtoSchema),
});

const threadWrappedResponseSchema = z.object({
  thread: threadDtoSchema,
});

const messageMediaParamsSchema = z.object({
  id: z.string().min(1).max(64).meta({ description: "ID de la conversación." }),
  messageId: z.string().min(1).max(64).meta({ description: "ID del mensaje." }),
});

const sendMessageJsonBodySchema = z.strictObject({
  body: z.string().trim().max(MAX_MANUAL_MESSAGE_CHARS).optional().meta({
    description:
      "Texto del mensaje (hasta 4096 caracteres, o 1024 si va como pie de un archivo de Conocimiento).",
  }),
  knowledgeFileId: z.string().trim().min(1).max(64).optional().meta({
    description: "ID de un archivo público de Conocimiento para adjuntar.",
  }),
});

const sendMessageMultipartBodySchema = z.object({
  file: binaryFileSchema.meta({
    description:
      "Archivo adjunto directo (imagen, PDF o documento, máx. 15 MB).",
  }),
  body: z.string().trim().max(1024).optional().meta({
    description: "Texto opcional que acompaña al archivo adjunto.",
  }),
});

const sendTemplateBodySchema = z.strictObject({
  name: z.string().trim().min(1).max(512).meta({
    description: "Nombre exacto de la plantilla aprobada en Meta.",
  }),
  language: z.string().trim().min(1).max(32).meta({
    description:
      "Código de idioma de la plantilla (por ejemplo `es` o `es_LA`).",
  }),
  parameters: z.array(z.string().max(4096)).max(100).optional().meta({
    description:
      "Valores de las variables del cuerpo en el orden definido por la plantilla.",
  }),
});

const updateThreadLeadBodySchema = z.strictObject({
  name: z.string().trim().max(160).nullable().optional(),
  email: z.string().trim().max(254).nullable().optional(),
  callTime: z.string().trim().max(200).nullable().optional(),
  collected: z
    .record(z.string().min(1).max(64), z.string().trim().max(500).nullable())
    .optional()
    .meta({
      description:
        "Mapa por clave de dato recopilado. Enviar `null` o cadena vacía borra ese dato.",
    }),
});

export const threadsSpecs: readonly EndpointSpec[] = [
  {
    method: "get",
    path: "/internal/threads",
    tag: "Threads",
    summary: "Listar conversaciones",
    description:
      "Lista las conversaciones de la empresa con filtros por etapa, estado del asistente, asignación y búsqueda, paginadas por cursor.",
    auth: "companyAccess",
    query: listThreadsQuerySchema,
    responses: {
      200: {
        description: "Página de conversaciones.",
        schema: z.object({
          threads: z.array(threadDtoSchema),
          nextCursor: z.string().nullable(),
        }),
      },
    },
  },
  {
    method: "get",
    path: "/internal/threads/summary",
    tag: "Threads",
    summary: "Obtener conteos de conversaciones",
    description:
      "Devuelve totales por etapa, estado del asistente, conversaciones asignadas al operador actual y cola sin asignar en `to_contact`.",
    auth: "companyAccess",
    responses: {
      200: {
        description: "Conteos resumidos para filtros y badges.",
        schema: threadsSummaryResponseSchema,
      },
    },
  },
  {
    method: "get",
    path: "/internal/threads/assignees",
    tag: "Threads",
    summary: "Listar asesores asignables",
    description:
      "Lista los operadores activos de la empresa a los que se puede asignar una conversación.",
    auth: "companyAccess",
    responses: {
      200: {
        description: "Lista de operadores disponibles.",
        schema: assigneesResponseSchema,
      },
    },
  },
  {
    method: "get",
    path: "/internal/threads/{id}",
    tag: "Threads",
    summary: "Obtener detalle de una conversación",
    description:
      "Devuelve la conversación, los campos recopilados etiquetados según la configuración, hasta los últimos 500 mensajes y las notas internas.",
    auth: "companyAccess",
    params: threadParamsSchema,
    responses: {
      200: {
        description: "Detalle completo de la conversación.",
        schema: getThreadResponseSchema,
      },
      404: {
        description: "Conversación no encontrada.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "get",
    path: "/internal/threads/{id}/messages/{messageId}/media",
    tag: "Threads",
    summary: "Descargar adjunto de un mensaje",
    description:
      "Descarga el archivo binario asociado a un mensaje entrante o saliente de la conversación.",
    auth: "companyAccess",
    params: messageMediaParamsSchema,
    responses: {
      200: {
        description: "Contenido binario del archivo adjunto.",
        contentType: "application/octet-stream",
      },
      404: {
        description: "Mensaje o archivo adjunto no disponible.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "post",
    path: "/internal/threads/{id}/pause",
    tag: "Threads",
    summary: "Pausar el asistente en una conversación",
    auth: "companyAccess",
    params: threadParamsSchema,
    responses: {
      200: {
        description: "Conversación actualizada con el asistente pausado.",
        schema: threadWrappedResponseSchema,
      },
      404: {
        description: "Conversación no encontrada.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "post",
    path: "/internal/threads/{id}/resume",
    tag: "Threads",
    summary: "Reanudar el asistente en una conversación",
    auth: "companyAccess",
    params: threadParamsSchema,
    responses: {
      200: {
        description: "Conversación actualizada con el asistente activo.",
        schema: threadWrappedResponseSchema,
      },
      404: {
        description: "Conversación no encontrada.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "post",
    path: "/internal/threads/{id}/clear-needs-human",
    tag: "Threads",
    summary: "Quitar aviso de atención humana",
    auth: "companyAccess",
    params: threadParamsSchema,
    responses: {
      200: {
        description: "Conversación actualizada sin marca de atención humana.",
        schema: threadWrappedResponseSchema,
      },
      404: {
        description: "Conversación no encontrada.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "post",
    path: "/internal/threads/{id}/crm-sync",
    tag: "Threads",
    summary: "Reintentar sincronización con HubSpot",
    auth: "companyAccess",
    params: threadParamsSchema,
    responses: {
      200: {
        description: "Sincronización encolada nuevamente.",
        schema: threadWrappedResponseSchema,
      },
      404: {
        description: "Conversación no encontrada.",
        schema: errorResponseSchema,
      },
      409: {
        description: "HubSpot no está habilitado para esta empresa.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "post",
    path: "/internal/threads/{id}/take",
    tag: "Threads",
    summary: "Tomar una conversación",
    description:
      "Asigna la conversación al operador autenticado. No disponible en modo acceso de soporte sin fila de operador.",
    auth: "companyAccess",
    params: threadParamsSchema,
    responses: {
      200: {
        description: "Conversación asignada al operador actual.",
        schema: threadWrappedResponseSchema,
      },
      404: {
        description: "Conversación no encontrada.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "post",
    path: "/internal/threads/{id}/assign",
    tag: "Threads",
    summary: "Asignar o desasignar una conversación",
    auth: "companyAccess",
    params: threadParamsSchema,
    body: {
      schema: z.strictObject({
        operatorId: z
          .string()
          .min(1)
          .max(64)
          .nullable()
          .meta({ description: "ID del operador o `null` para desasignar." }),
      }),
    },
    responses: {
      200: {
        description: "Conversación actualizada con la nueva asignación.",
        schema: threadWrappedResponseSchema,
      },
      404: {
        description: "Conversación u operador no encontrado.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "post",
    path: "/internal/threads/{id}/stage",
    tag: "Threads",
    summary: "Cambiar la etapa de una conversación",
    auth: "companyAccess",
    params: threadParamsSchema,
    body: {
      schema: z.strictObject({
        stage: z
          .string()
          .trim()
          .min(1)
          .max(40)
          .regex(/^[a-zA-Z][a-zA-Z0-9_]*$/)
          .meta({
            description: "Clave de la etapa configurada en la empresa.",
          }),
      }),
    },
    responses: {
      200: {
        description: "Conversación actualizada con la nueva etapa.",
        schema: threadWrappedResponseSchema,
      },
      404: {
        description: "Conversación no encontrada.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "post",
    path: "/internal/threads/{id}/messages",
    tag: "Threads",
    summary: "Enviar mensaje manual al lead",
    description:
      "Envía texto libre, un archivo público de Conocimiento (JSON) o un archivo adjunto directo (`multipart/form-data`) dentro de la ventana de 24 horas de WhatsApp. Pausa el asistente automáticamente.",
    auth: "companyAccess",
    params: threadParamsSchema,
    bodyDescription:
      "Acepta `application/json` (texto y/o `knowledgeFileId`) o `multipart/form-data` (campo `file` más `body` opcional).",
    bodies: {
      "application/json": {
        schema: sendMessageJsonBodySchema,
      },
      "multipart/form-data": {
        schema: sendMessageMultipartBodySchema,
      },
    },
    responses: {
      201: {
        description: "Mensaje registrado (con estado `sent` o `failed`).",
        schema: z.object({
          thread: threadDtoSchema,
          message: messageDtoSchema,
        }),
      },
      404: {
        description: "Conversación o archivo de Conocimiento no encontrado.",
        schema: errorResponseSchema,
      },
      409: {
        description:
          "Ventana de 24 horas cerrada o archivo de Conocimiento privado.",
        schema: errorResponseSchema,
      },
      413: {
        description: "El archivo adjunto supera el límite permitido (15 MB).",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "post",
    path: "/internal/threads/{id}/templates",
    tag: "Threads",
    summary: "Enviar plantilla aprobada de WhatsApp",
    description:
      "Envía una plantilla aprobada por Meta (funciona incluso fuera de la ventana de 24 horas). Pausa el asistente y asigna el hilo si estaba sin asignar.",
    auth: "companyAccess",
    params: threadParamsSchema,
    body: {
      schema: sendTemplateBodySchema,
    },
    responses: {
      201: {
        description: "Plantilla registrada y enviada (o fallida).",
        schema: z.object({
          thread: threadDtoSchema,
          message: messageDtoSchema,
        }),
      },
      404: {
        description: "Conversación no encontrada.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "post",
    path: "/internal/threads/{id}/notes",
    tag: "Threads",
    summary: "Crear nota interna en una conversación",
    description:
      "Agrega una nota interna visible solo en el panel. No se envía al lead, al modelo ni a HubSpot, y no pausa el asistente.",
    auth: "companyAccess",
    params: threadParamsSchema,
    body: {
      schema: noteBodySchema,
    },
    responses: {
      201: {
        description: "Nota interna creada.",
        schema: z.object({ note: threadNoteDtoSchema }),
      },
      404: {
        description: "Conversación no encontrada.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "patch",
    path: "/internal/threads/{id}/notes/{noteId}",
    tag: "Threads",
    summary: "Editar nota interna",
    description:
      "Modifica el texto de una nota interna. Solo el autor (o un administrador en acceso de soporte) puede editarla.",
    auth: "companyAccess",
    params: noteParamsSchema,
    body: {
      schema: noteBodySchema,
    },
    responses: {
      200: {
        description: "Nota interna actualizada.",
        schema: z.object({ note: threadNoteDtoSchema }),
      },
      404: {
        description: "Conversación o nota no encontrada.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "delete",
    path: "/internal/threads/{id}/notes/{noteId}",
    tag: "Threads",
    summary: "Eliminar nota interna",
    description:
      "Elimina una nota interna. Solo el autor (o un administrador en acceso de soporte) puede eliminarla.",
    auth: "companyAccess",
    params: noteParamsSchema,
    responses: {
      204: {
        description: "Nota interna eliminada.",
      },
      404: {
        description: "Conversación o nota no encontrada.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "patch",
    path: "/internal/threads/{id}",
    tag: "Threads",
    summary: "Editar datos del lead",
    description:
      "Actualiza nombre, email, horario preferido de contacto o datos recopilados del lead sin cambiar la etapa ni pausar el asistente.",
    auth: "companyAccess",
    params: threadParamsSchema,
    body: {
      schema: updateThreadLeadBodySchema,
    },
    responses: {
      200: {
        description: "Conversación y campos recopilados actualizados.",
        schema: z.object({
          thread: threadDtoSchema,
          fields: z.array(collectedRowSchema),
        }),
      },
      404: {
        description: "Conversación no encontrada.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "delete",
    path: "/internal/threads/{id}",
    tag: "Threads",
    summary: "Eliminar conversación",
    description:
      "Elimina permanentemente la conversación, sus mensajes, notas y adjuntos no referenciados.",
    auth: "companyAccess",
    params: threadParamsSchema,
    responses: {
      204: {
        description: "Conversación eliminada.",
      },
      404: {
        description: "Conversación no encontrada.",
        schema: errorResponseSchema,
      },
    },
  },
];
