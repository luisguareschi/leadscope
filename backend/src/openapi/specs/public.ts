import { z } from "zod";
import { errorResponseSchema, okResponseSchema } from "../shared-schemas.js";
import type { EndpointSpec } from "../types.js";

const companySlugParams = z.object({
  companySlug: z
    .string()
    .min(1)
    .max(64)
    .meta({ description: "Identificador (slug) de la empresa." }),
});

const kapsoWebhookBodySchema = z.union([
  z
    .object({
      message: z
        .record(z.string(), z.unknown())
        .optional()
        .meta({ description: "Mensaje individual enviado por Kapso." }),
      conversation: z
        .object({
          contact_name: z.string().nullable().optional(),
          phone_number: z.string().nullable().optional(),
          phone_number_id: z.string().nullable().optional(),
          business_scoped_user_id: z.string().nullable().optional(),
          parent_business_scoped_user_id: z.string().nullable().optional(),
          username: z.string().nullable().optional(),
        })
        .loose()
        .optional(),
      phone_number_id: z.string().nullable().optional(),
    })
    .loose(),
  z
    .object({
      type: z.string().optional(),
      batch: z.literal(true),
      data: z
        .array(z.record(z.string(), z.unknown()))
        .meta({ description: "Lista de eventos agrupados en el lote." }),
    })
    .loose(),
]);

const formLeadText = z.union([z.string(), z.number()]).optional();

const formLeadBodySchema = z
  .object({
    phone: formLeadText.meta({
      description:
        "Teléfono del lead (requerido si no se envía mobilephone o hs_whatsapp_phone_number).",
    }),
    mobilephone: formLeadText,
    hs_whatsapp_phone_number: formLeadText,
    email: formLeadText,
    name: formLeadText,
    firstname: formLeadText,
    lastname: formLeadText,
    crmContactId: formLeadText,
    hs_object_id: formLeadText,
    objectId: formLeadText,
  })
  .loose();

const formLeadResponseSchema = z.object({
  threadId: z.string(),
  welcome: z.enum([
    "sent",
    "already_in_conversation",
    "no_template",
    "assistant_paused",
  ]),
});

export const publicSpecs: readonly EndpointSpec[] = [
  {
    method: "get",
    path: "/health",
    tag: "Health",
    summary: "Verificar estado del servicio",
    description:
      "Comprueba que el proceso HTTP responde y que la base de datos acepta consultas.",
    auth: "none",
    responses: {
      200: {
        description: "Servicio operativo y base de datos accesible.",
        schema: okResponseSchema,
      },
    },
  },
  {
    method: "post",
    path: "/webhooks/kapso/{companySlug}",
    tag: "Webhooks",
    summary: "Recibir webhook de WhatsApp (Kapso)",
    description:
      "Procesa eventos v2 de Kapso (mensajes entrantes, ecos de WhatsApp Business App y estados de entrega), tanto individuales como en lote. La firma HMAC-SHA256 cubre los bytes exactos del cuerpo.",
    auth: "kapsoWebhook",
    params: companySlugParams,
    headers: z.object({
      "X-Webhook-Event": z.string().optional().meta({
        description:
          "Nombre del evento Kapso v2, por ejemplo `whatsapp.message.received`, `whatsapp.message.sent`, `whatsapp.message.delivered`, `whatsapp.message.read` o `whatsapp.message.failed`.",
      }),
    }),
    body: {
      schema: kapsoWebhookBodySchema,
      description:
        "Evento individual o lote (`batch: true`) enviado por Kapso.",
    },
    responses: {
      200: {
        description: "Webhook verificado y procesado.",
        schema: okResponseSchema,
      },
    },
  },
  {
    method: "post",
    path: "/hooks/crm/form-lead/{companySlug}",
    tag: "Webhooks",
    summary: "Registrar lead desde formulario o CRM",
    description:
      "Crea o actualiza el hilo de un lead proveniente de un formulario (compatible con webhooks de HubSpot) y envía la plantilla de bienvenida aprobada una sola vez si corresponde.",
    auth: "formLeadSecret",
    params: companySlugParams,
    body: {
      schema: formLeadBodySchema,
      description:
        "Datos del lead. Acepta campos propios (`phone`, `name`, `email`, `crmContactId`) y propiedades planas de contacto de HubSpot.",
    },
    responses: {
      200: {
        description: "Lead registrado y resultado del envío de bienvenida.",
        schema: formLeadResponseSchema,
      },
      502: {
        description: "WhatsApp no pudo enviar la plantilla de bienvenida.",
        schema: errorResponseSchema,
      },
    },
  },
];
