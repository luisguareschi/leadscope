import { z } from "zod";
import {
  companyParamsSchema,
  createCompanyBodySchema,
  deleteCompanyBodySchema,
  listCompaniesQuerySchema,
} from "../../features/companies/company-params.js";
import {
  companiesMetricsQuerySchema,
  metricsRangeQuerySchema,
} from "../../features/metrics/metrics-range.js";
import {
  addOperatorBodySchema,
  companyOperatorsParamsSchema,
  operatorParamsSchema,
} from "../../features/operators/operator-params.js";
import {
  companyDtoSchema,
  errorResponseSchema,
  inviteOutcomeSchema,
  isoDateTimeSchema,
  operatorDtoSchema,
} from "../shared-schemas.js";
import type { EndpointSpec } from "../types.js";

const modelUsageWithUsdSchema = z.object({
  model: z.string(),
  calls: z.number().int(),
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  cacheReadTokens: z.number().int(),
  cacheWriteTokens: z.number().int(),
  usd: z.number().nullable(),
});

const companyMetricsResponseSchema = z.object({
  company: z.object({
    id: z.string(),
    name: z.string(),
    slug: z.string(),
    timezone: z.string(),
    assistantPaused: z.boolean(),
  }),
  range: z.object({
    from: z.string(),
    to: z.string(),
    days: z.number().int(),
  }),
  generatedAt: isoDateTimeSchema,
  leads: z.number().int(),
  leadsBySource: z.object({
    whatsapp: z.number().int(),
    form: z.number().int(),
  }),
  leadsPerDay: z.array(
    z.object({
      date: z.string(),
      qualifying: z.number().int(),
      to_contact: z.number().int(),
      contacted: z.number().int(),
      not_interested: z.number().int(),
      disqualified: z.number().int(),
      no_response: z.number().int(),
    }),
  ),
  funnel: z.object({
    leads: z.number().int(),
    qualified: z.number().int(),
    qualificationRate: z.number().nullable(),
    contacted: z.number().int(),
    contactedRate: z.number().nullable(),
    qualifying: z.number().int(),
    toContact: z.number().int(),
    notInterested: z.number().int(),
    notInterestedRate: z.number().nullable(),
    disqualified: z.number().int(),
    noResponse: z.number().int(),
  }),
  forms: z.object({
    leads: z.number().int(),
    replied: z.number().int(),
    replyRate: z.number().nullable(),
  }),
  outOfHours: z.number().int(),
  outOfHoursRate: z.number().nullable(),
  timeToContact: z.object({
    count: z.number().int(),
    medianMinutes: z.number().nullable(),
    p90Minutes: z.number().nullable(),
  }),
  advisors: z.array(
    z.object({
      operatorId: z.string(),
      email: z.string(),
      assigned: z.number().int(),
      pendingOver24h: z.number().int(),
      contactedInRange: z.number().int(),
      medianMinutesToContact: z.number().nullable(),
    }),
  ),
  assistant: z.object({
    autonomousLeads: z.number().int(),
    autonomyRate: z.number().nullable(),
    nonTextLeads: z.number().int(),
    nonTextRate: z.number().nullable(),
    nonTextMessages: z.number().int(),
    failedOutboundMessages: z.number().int(),
    fieldCompletion: z.array(
      z.object({
        key: z.string(),
        name: z.string(),
        required: z.boolean(),
        collected: z.number().int(),
        rate: z.number().nullable(),
      }),
    ),
  }),
  queue: z.object({
    toContact: z.number().int(),
    unassigned: z.number().int(),
    unassignedOver24h: z.number().int(),
    oldestWaitingMinutes: z.number().nullable(),
  }),
  needsHuman: z.object({
    total: z.number().int(),
    pausedManually: z.number().int(),
    byReason: z.record(z.string(), z.number().int()),
  }),
  knowledge: z.object({
    files: z.number().int(),
    lastUploadAt: isoDateTimeSchema.nullable(),
    daysSinceLastUpload: z.number().int().nullable(),
  }),
  hubspot: z.object({
    enabled: z.boolean(),
    pending: z.number().int(),
    failing: z.number().int(),
  }),
  spend: z.object({
    anthropic: z.object({
      usd: z.number().nullable(),
      calls: z.number().int(),
      byModel: z.array(modelUsageWithUsdSchema),
      unpricedModels: z.array(z.string()),
      realUsd: z.number().nullable(),
      testUsd: z.number().nullable(),
      realCalls: z.number().int(),
      testCalls: z.number().int(),
    }),
    whatsapp: z.object({
      usd: z.number(),
      templates: z.number().int(),
      serviceMessages: z.number().int(),
      freeServiceMessages: z.number().int(),
      billableServiceMessages: z.number().int(),
      currentMonthTotalMessages: z.number().int(),
    }),
    totalUsd: z.number(),
    projectedMonthlyUsd: z.number().nullable(),
    perLeadUsd: z.number().nullable(),
    anthropicPerLeadUsd: z.number().nullable(),
  }),
});

const companiesMetricsResponseSchema = z.object({
  range: z.object({
    from: z.string(),
    to: z.string(),
  }),
  rows: z.array(
    z.object({
      company: z.object({
        id: z.string(),
        name: z.string(),
        slug: z.string(),
        archived: z.boolean(),
        assistantPaused: z.boolean(),
      }),
      leads: z.number().int(),
      qualificationRate: z.number().nullable(),
      contactedRate: z.number().nullable(),
      medianMinutesToContact: z.number().nullable(),
      unassignedToContact: z.number().int(),
      needsHuman: z.number().int(),
      issuesCount: z.number().int(),
      daysSinceLastUpload: z.number().int().nullable(),
      spendUsd: z.number(),
      anthropicUsd: z.number().nullable(),
    }),
  ),
});

const authUserRemovalSchema = z.union([
  z.object({
    status: z.enum(["removed", "kept_platform_admin", "kept_operator", "none"]),
  }),
  z.object({
    status: z.literal("failed"),
    message: z.string(),
  }),
]);

export const metricsCompaniesSpecs: readonly EndpointSpec[] = [
  {
    method: "get",
    path: "/internal/metrics",
    tag: "Metrics",
    summary: "Obtener métricas de una empresa",
    description:
      "Calcula embudo de leads, tiempos de contacto, actividad de asesores, estado operativo y estimación de gasto (Anthropic + WhatsApp) en el rango de fechas solicitado.",
    auth: "bearerSession",
    query: metricsRangeQuerySchema.extend({
      companyId: z.string().optional().meta({
        description:
          "Solo para administradores de plataforma sin acceso activo por header `X-Company-Id`.",
      }),
    }),
    responses: {
      200: {
        description: "Métricas detalladas de la empresa.",
        schema: companyMetricsResponseSchema,
      },
      404: {
        description: "Empresa no encontrada.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "get",
    path: "/internal/metrics/companies",
    tag: "Metrics",
    summary: "Comparar métricas entre todas las empresas",
    description:
      "Devuelve una tabla comparativa por empresa (solo administradores de plataforma), usando `America/Montevideo` para los límites del rango.",
    auth: "platformAdmin",
    query: companiesMetricsQuerySchema,
    responses: {
      200: {
        description: "Comparativa de métricas por empresa.",
        schema: companiesMetricsResponseSchema,
      },
    },
  },
  {
    method: "get",
    path: "/internal/companies",
    tag: "Companies",
    summary: "Listar empresas",
    auth: "platformAdmin",
    query: listCompaniesQuerySchema,
    responses: {
      200: {
        description: "Empresas filtradas por estado.",
        schema: z.object({
          companies: z.array(companyDtoSchema),
        }),
      },
    },
  },
  {
    method: "post",
    path: "/internal/companies",
    tag: "Companies",
    summary: "Crear empresa y su primer operador",
    description:
      "Crea una empresa con configuración e instrucciones iniciales, HubSpot desactivado y su primer operador invitado por Supabase Auth.",
    auth: "platformAdmin",
    body: {
      schema: createCompanyBodySchema,
    },
    responses: {
      201: {
        description: "Empresa creada y resultado de la invitación inicial.",
        schema: z.object({
          company: companyDtoSchema,
          invite: inviteOutcomeSchema.nullable(),
        }),
      },
      409: {
        description: "El slug ya está en uso.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "post",
    path: "/internal/companies/{companyId}/archive",
    tag: "Companies",
    summary: "Archivar empresa",
    auth: "platformAdmin",
    params: companyParamsSchema,
    responses: {
      200: {
        description: "Empresa archivada.",
        schema: z.object({ company: companyDtoSchema }),
      },
      404: {
        description: "Empresa no encontrada.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "post",
    path: "/internal/companies/{companyId}/restore",
    tag: "Companies",
    summary: "Restaurar empresa archivada",
    auth: "platformAdmin",
    params: companyParamsSchema,
    responses: {
      200: {
        description: "Empresa restaurada.",
        schema: z.object({ company: companyDtoSchema }),
      },
      404: {
        description: "Empresa no encontrada.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "put",
    path: "/internal/companies/{companyId}/assistant-paused",
    tag: "Companies",
    summary: "Pausar o reanudar el asistente de una empresa",
    auth: "platformAdmin",
    params: companyParamsSchema,
    body: {
      schema: z.strictObject({ paused: z.boolean() }),
    },
    responses: {
      200: {
        description: "Empresa actualizada.",
        schema: z.object({ company: companyDtoSchema }),
      },
      404: {
        description: "Empresa no encontrada.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "delete",
    path: "/internal/companies/{companyId}",
    tag: "Companies",
    summary: "Eliminar empresa permanentemente",
    description:
      "Elimina la empresa y todos sus datos asociados. Requiere confirmar escribiendo el `slug` exacto en `confirmSlug`.",
    auth: "platformAdmin",
    params: companyParamsSchema,
    body: {
      schema: deleteCompanyBodySchema,
    },
    responses: {
      200: {
        description:
          "Empresa eliminada y resumen de limpieza de usuarios Auth.",
        schema: z.object({
          deleted: z.object({ id: z.string(), slug: z.string() }),
          authUsers: z.object({
            removed: z.number().int(),
            kept: z.number().int(),
            failed: z.array(z.string()),
          }),
        }),
      },
      404: {
        description: "Empresa no encontrada.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "get",
    path: "/internal/companies/{companyId}/operators",
    tag: "Operators",
    summary: "Listar operadores de una empresa",
    auth: "platformAdmin",
    params: companyOperatorsParamsSchema,
    responses: {
      200: {
        description: "Operadores de la empresa con su estado de acceso.",
        schema: z.object({
          operators: z.array(operatorDtoSchema),
        }),
      },
      404: {
        description: "Empresa no encontrada.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "post",
    path: "/internal/companies/{companyId}/operators",
    tag: "Operators",
    summary: "Agregar e invitar operador a una empresa",
    auth: "platformAdmin",
    params: companyOperatorsParamsSchema,
    body: {
      schema: addOperatorBodySchema,
    },
    responses: {
      201: {
        description: "Operador creado y resultado de invitación o vínculo.",
        schema: z.object({
          operator: operatorDtoSchema,
          invite: inviteOutcomeSchema,
        }),
      },
      404: {
        description: "Empresa no encontrada.",
        schema: errorResponseSchema,
      },
      409: {
        description: "Ese email ya es operador de esta empresa.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "post",
    path: "/internal/companies/{companyId}/operators/{operatorId}/invite",
    tag: "Operators",
    summary: "Reenviar invitación o enlace de contraseña",
    auth: "platformAdmin",
    params: operatorParamsSchema,
    responses: {
      200: {
        description: "Operador actualizado y resultado del envío.",
        schema: z.object({
          operator: operatorDtoSchema,
          invite: inviteOutcomeSchema,
        }),
      },
      404: {
        description: "Empresa u operador no encontrado.",
        schema: errorResponseSchema,
      },
      409: {
        description: "El operador está archivado.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "post",
    path: "/internal/companies/{companyId}/operators/{operatorId}/archive",
    tag: "Operators",
    summary: "Archivar operador",
    auth: "platformAdmin",
    params: operatorParamsSchema,
    responses: {
      200: {
        description: "Operador archivado.",
        schema: z.object({ operator: operatorDtoSchema }),
      },
      404: {
        description: "Empresa u operador no encontrado.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "post",
    path: "/internal/companies/{companyId}/operators/{operatorId}/restore",
    tag: "Operators",
    summary: "Restaurar operador archivado",
    auth: "platformAdmin",
    params: operatorParamsSchema,
    responses: {
      200: {
        description: "Operador restaurado.",
        schema: z.object({ operator: operatorDtoSchema }),
      },
      404: {
        description: "Empresa u operador no encontrado.",
        schema: errorResponseSchema,
      },
    },
  },
  {
    method: "delete",
    path: "/internal/companies/{companyId}/operators/{operatorId}",
    tag: "Operators",
    summary: "Eliminar operador",
    description:
      "Elimina la fila del operador y, si no pertenece a otra empresa ni es administrador de plataforma, elimina su usuario en Supabase Auth.",
    auth: "platformAdmin",
    params: operatorParamsSchema,
    responses: {
      200: {
        description: "Resultado de la limpieza del usuario de autenticación.",
        schema: z.object({ authUser: authUserRemovalSchema }),
      },
      404: {
        description: "Empresa u operador no encontrado.",
        schema: errorResponseSchema,
      },
    },
  },
];
