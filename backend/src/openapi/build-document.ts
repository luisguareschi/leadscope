import type { Express } from "express";
import { z } from "zod";
import { COMPANY_ID_HEADER } from "../http/company-access.js";
import { KAPSO_SIGNATURE_HEADER } from "../integrations/whatsapp/kapso/kapso-signature.js";
import { collectAppEndpoints } from "./collect-routes.js";
import { extractResponseSchemas } from "./ts-response-schemas.js";
import type {
  AuthScheme,
  BodyContentType,
  BodySpec,
  EndpointSpecMeta,
  JsonObject,
  MultiBodyEntry,
  TagName,
} from "./types.js";

type OpenApiTag = { name: TagName; description: string };

const TAG_DEFINITIONS: readonly OpenApiTag[] = [
  { name: "Health", description: "Estado del servicio y base de datos." },
  {
    name: "Webhooks",
    description:
      "Webhooks entrantes desde Kapso (WhatsApp) y formularios externos / CRM.",
  },
  {
    name: "Session",
    description: "Sesión actual del operador, empresas activas y permisos.",
  },
  {
    name: "Push",
    description:
      "Suscripciones Web Push del dispositivo y preferencias de aviso.",
  },
  {
    name: "Threads",
    description:
      "Conversaciones con leads, mensajes, plantillas, notas internas y acciones de asesor.",
  },
  {
    name: "Knowledge",
    description:
      "Archivos y carpetas de conocimiento de la empresa (internos y públicos).",
  },
  {
    name: "Settings",
    description:
      "Configuración del asistente, instrucciones, pausa global, historial y vista previa del prompt.",
  },
  {
    name: "Secrets",
    description:
      "Claves cifradas por empresa (Anthropic, Kapso, HubSpot y formularios).",
  },
  {
    name: "WhatsApp",
    description:
      "Verificación de conexión Kapso, plantillas aprobadas y sincronización de historial.",
  },
  {
    name: "Integrations",
    description:
      "Activación de HubSpot y pruebas de conexión para HubSpot, Anthropic y formularios.",
  },
  {
    name: "Assistant Test",
    description:
      "Simulación interactiva de turnos del asistente con configuración guardada o borrador.",
  },
  {
    name: "Metrics",
    description:
      "Métricas de leads, tiempos de contacto, embudo y gasto estimado.",
  },
  {
    name: "Companies",
    description:
      "Administración de empresas (solo administradores de plataforma).",
  },
  {
    name: "Operators",
    description:
      "Gestión de operadores e invitaciones por empresa (solo administradores de plataforma).",
  },
];

const INFO_DESCRIPTION = `API HTTP del backend de LeadScope.

### Autenticación en desarrollo local (\`AUTH_MODE=dev\`)
Cuando el backend corre localmente con \`AUTH_MODE=dev\`, puedes autenticarte en las rutas \`/internal/*\` enviando un Bearer token con el formato:

\`\`\`
Authorization: Bearer dev:<email>
\`\`\`

Por ejemplo, \`dev:admin@example.com\` o \`dev:operador@empresa.com\`. En producción (\`AUTH_MODE=supabase\`) se requiere un JWT válido emitido por Supabase Auth.

### Selección de empresa (\`${COMPANY_ID_HEADER}\`)
- Si el usuario pertenece a una sola empresa, el header \`${COMPANY_ID_HEADER}\` es opcional.
- Si pertenece a varias empresas, envíalo para elegir en cuál operar.
- Si es administrador de plataforma (\`PLATFORM_ADMIN_EMAILS\`), puede enviar \`${COMPANY_ID_HEADER}\` para entrar por **acceso de soporte** (las escrituras quedan auditadas).`;

const ERROR_RESPONSE_SCHEMA: JsonObject = {
  type: "object",
  properties: {
    error: {
      type: "object",
      properties: {
        code: { type: "string" },
        message: { type: "string" },
        fields: {
          type: "object",
          additionalProperties: { type: "string" },
        },
      },
      required: ["code", "message"],
    },
  },
  required: ["error"],
};

function stripDollarSchema(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripDollarSchema);
  }
  if (value && typeof value === "object") {
    const out: JsonObject = {};
    for (const [key, entry] of Object.entries(value as JsonObject)) {
      if (key === "$schema") continue;
      out[key] = stripDollarSchema(entry);
    }
    return out;
  }
  return value;
}

function toJsonSchema(schema: z.ZodType): JsonObject {
  const raw = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
  return stripDollarSchema(raw) as JsonObject;
}

function isZodSchema(value: BodySpec | z.ZodType): value is z.ZodType {
  return value instanceof z.ZodType;
}

function buildMultipartSchema(entry: {
  schema?: z.ZodType;
  fileField?: string;
  fileRequired?: boolean;
  fileDescription?: string;
}): JsonObject {
  const base: JsonObject = entry.schema
    ? toJsonSchema(entry.schema)
    : { type: "object", properties: {} };

  if (!entry.fileField) return base;

  const properties: JsonObject = {
    ...((base.properties as JsonObject | undefined) ?? {}),
    [entry.fileField]: {
      type: "string",
      format: "binary",
      ...(entry.fileDescription ? { description: entry.fileDescription } : {}),
    },
  };

  const required = Array.isArray(base.required)
    ? [...(base.required as string[])]
    : [];
  const fileIsRequired = entry.fileRequired ?? true;
  if (fileIsRequired && !required.includes(entry.fileField)) {
    required.push(entry.fileField);
  }

  return {
    ...base,
    type: "object",
    properties,
    ...(required.length > 0 ? { required } : {}),
  };
}

function buildBodyMediaSchema(
  contentType: BodyContentType,
  entry: MultiBodyEntry | BodySpec,
): JsonObject {
  if (contentType === "multipart/form-data") {
    return buildMultipartSchema(entry);
  }
  return entry.schema ? toJsonSchema(entry.schema) : { type: "object" };
}

function extractParameters(
  schema: z.ZodType,
  location: "path" | "query" | "header",
): JsonObject[] {
  const json = toJsonSchema(schema);
  const properties = (json.properties ?? {}) as Record<string, JsonObject>;
  const requiredSet = new Set(
    Array.isArray(json.required) ? (json.required as string[]) : [],
  );

  return Object.entries(properties).map(([name, rawSchema]) => {
    const { description, ...propSchema } = rawSchema;
    return {
      name,
      in: location,
      required: location === "path" ? true : requiredSet.has(name),
      ...(typeof description === "string" ? { description } : {}),
      schema: propSchema,
    };
  });
}

function securityFor(auth: AuthScheme): JsonObject[] {
  switch (auth) {
    case "none":
      return [];
    case "kapsoWebhook":
      return [{ kapsoSignature: [] }];
    case "formLeadSecret":
      return [{ formLeadSecret: [] }, { formLeadBearer: [] }];
    case "bearerSession":
    case "companyAccess":
      return [{ bearerAuth: [] }, { bearerAuth: [], companyId: [] }];
    case "platformAdmin":
      return [{ bearerAuth: [] }];
  }
}

const errorJsonContent = {
  "application/json": {
    schema: { $ref: "#/components/schemas/ErrorResponse" },
  },
};

function defaultErrorResponses(
  meta: EndpointSpecMeta,
  auth: AuthScheme,
): Record<string, { description: string; content: typeof errorJsonContent }> {
  const defaults: Record<
    string,
    { description: string; content: typeof errorJsonContent }
  > = {};

  const hasInput = Boolean(
    meta.params || meta.query || meta.headers || meta.body || meta.bodies,
  );
  if (hasInput) {
    defaults["400"] = {
      description: "Parámetros o cuerpo de solicitud inválidos.",
      content: errorJsonContent,
    };
  }

  switch (auth) {
    case "none":
      break;
    case "kapsoWebhook":
      defaults["401"] = {
        description: `Firma ${KAPSO_SIGNATURE_HEADER} inválida o ausente.`,
        content: errorJsonContent,
      };
      defaults["404"] = {
        description: "Empresa no encontrada o archivada.",
        content: errorJsonContent,
      };
      break;
    case "formLeadSecret":
      defaults["401"] = {
        description: "Secreto de formulario inválido o ausente.",
        content: errorJsonContent,
      };
      defaults["404"] = {
        description: "Empresa no encontrada o archivada.",
        content: errorJsonContent,
      };
      break;
    case "bearerSession":
      defaults["401"] = {
        description: "No autenticado o sesión inválida/expirada.",
        content: errorJsonContent,
      };
      defaults["403"] = {
        description: "El usuario no tiene acceso al panel.",
        content: errorJsonContent,
      };
      break;
    case "companyAccess":
      defaults["401"] = {
        description: "No autenticado o sesión inválida/expirada.",
        content: errorJsonContent,
      };
      defaults["403"] = {
        description:
          "Sin acceso a la empresa solicitada, empresa archivada u operador archivado.",
        content: errorJsonContent,
      };
      break;
    case "platformAdmin":
      defaults["401"] = {
        description: "No autenticado o sesión inválida/expirada.",
        content: errorJsonContent,
      };
      defaults["403"] = {
        description:
          "Se requieren permisos de administrador de plataforma (PLATFORM_ADMIN_EMAILS).",
        content: errorJsonContent,
      };
      break;
  }

  return defaults;
}

function buildRequestBody(meta: EndpointSpecMeta): JsonObject | undefined {
  if (meta.bodies) {
    const content: JsonObject = {};
    for (const [rawType, entry] of Object.entries(meta.bodies)) {
      if (!entry) continue;
      const contentType = rawType as BodyContentType;
      content[contentType] = {
        schema: buildBodyMediaSchema(contentType, entry),
      };
    }
    if (Object.keys(content).length === 0) return undefined;
    return {
      required: meta.bodyRequired ?? true,
      ...(meta.bodyDescription ? { description: meta.bodyDescription } : {}),
      content,
    };
  }

  if (!meta.body) return undefined;

  if (isZodSchema(meta.body)) {
    return {
      required: meta.bodyRequired ?? true,
      ...(meta.bodyDescription ? { description: meta.bodyDescription } : {}),
      content: {
        "application/json": {
          schema: toJsonSchema(meta.body),
        },
      },
    };
  }

  const contentType: BodyContentType =
    meta.body.contentType ?? "application/json";
  const description = meta.body.description ?? meta.bodyDescription;
  return {
    required: meta.body.required ?? meta.bodyRequired ?? true,
    ...(description ? { description } : {}),
    content: {
      [contentType]: {
        schema: buildBodyMediaSchema(contentType, meta.body),
      },
    },
  };
}

function defaultStatusDescription(statusCode: number): string {
  switch (statusCode) {
    case 200:
      return "Solicitud completada correctamente.";
    case 201:
      return "Recurso creado correctamente.";
    case 202:
      return "Solicitud aceptada para procesamiento.";
    case 204:
      return "Operación completada sin contenido.";
    default:
      return "Respuesta exitosa.";
  }
}

function buildResponses(
  meta: EndpointSpecMeta,
  auth: AuthScheme,
  responseSchemas: ReadonlyMap<string, JsonObject>,
): JsonObject {
  const responses: JsonObject = { ...defaultErrorResponses(meta, auth) };
  const inferredSchema = responseSchemas.get(meta.operationId);

  for (const statusCode of meta.statuses) {
    const description =
      meta.responseDescription ?? defaultStatusDescription(statusCode);
    const entry: JsonObject = { description };

    if (statusCode === 204) {
      responses[String(statusCode)] = entry;
      continue;
    }

    if (meta.responseContentType) {
      entry.content = {
        [meta.responseContentType]: {
          schema: { type: "string", format: "binary" },
        },
      };
    } else if (!meta.isRaw) {
      entry.content = {
        "application/json": {
          schema: inferredSchema ?? {},
        },
      };
    }

    responses[String(statusCode)] = entry;
  }

  return responses;
}

export type OpenApiDocument = {
  openapi: "3.1.0";
  info: {
    title: string;
    version: string;
    description: string;
  };
  servers: Array<{ url: string; description?: string }>;
  tags: OpenApiTag[];
  components: {
    securitySchemes: Record<string, JsonObject>;
    schemas: Record<string, JsonObject>;
  };
  paths: Record<string, Record<string, JsonObject>>;
};

export function buildOpenApiDocumentFromApp(
  app: Express,
  options: {
    serverUrl?: string;
    responseSchemas?: ReadonlyMap<string, JsonObject>;
  } = {},
): OpenApiDocument {
  const serverUrl = options.serverUrl ?? "http://localhost:3001";
  const responseSchemas = options.responseSchemas ?? extractResponseSchemas();
  const discovered = collectAppEndpoints(app);

  const paths: Record<string, Record<string, JsonObject>> = {};
  const usedOperationIds = new Set<string>();

  for (const endpoint of discovered) {
    const { meta, method, path } = endpoint;
    const tag = meta.tag ?? endpoint.inheritedTag;
    if (!tag) {
      throw new Error(
        `Endpoint "${meta.operationId}" (${method.toUpperCase()} ${path}) has no OpenAPI tag.`,
      );
    }
    const auth: AuthScheme = meta.auth ?? endpoint.inheritedAuth ?? "none";

    const pathItem = (paths[path] ??= {});
    if (pathItem[method]) {
      throw new Error(
        `Duplicate OpenAPI endpoint: ${method.toUpperCase()} ${path}`,
      );
    }

    if (usedOperationIds.has(meta.operationId)) {
      throw new Error(`Duplicate OpenAPI operationId: ${meta.operationId}`);
    }
    usedOperationIds.add(meta.operationId);

    const parameters: JsonObject[] = [
      ...(meta.params ? extractParameters(meta.params, "path") : []),
      ...(meta.query ? extractParameters(meta.query, "query") : []),
      ...(meta.headers ? extractParameters(meta.headers, "header") : []),
    ];

    const requestBody = buildRequestBody(meta);

    const operation: JsonObject = {
      operationId: meta.operationId,
      tags: [tag],
      summary: meta.summary,
      ...(meta.description ? { description: meta.description } : {}),
      security: securityFor(auth),
      ...(parameters.length > 0 ? { parameters } : {}),
      ...(requestBody ? { requestBody } : {}),
      responses: buildResponses(meta, auth, responseSchemas),
    };

    pathItem[method] = operation;
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "LeadScope API",
      version: "0.1.0",
      description: INFO_DESCRIPTION,
    },
    servers: [{ url: serverUrl, description: "Servidor local / actual" }],
    tags: [...TAG_DEFINITIONS],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
          description:
            "Token JWT de Supabase Auth. En desarrollo local con AUTH_MODE=dev, usa `dev:<email>` (por ejemplo, `dev:admin@example.com`).",
        },
        companyId: {
          type: "apiKey",
          in: "header",
          name: COMPANY_ID_HEADER,
          description:
            "ID de la empresa activa. Opcional si el operador pertenece a una sola empresa; obligatorio para cambiar entre empresas o entrar como administrador de plataforma por acceso de soporte.",
        },
        kapsoSignature: {
          type: "apiKey",
          in: "header",
          name: "X-Webhook-Signature",
          description:
            "Firma HMAC-SHA256 en hexadecimal del cuerpo exacto (raw body) firmada con `kapsoWebhookSecret`, sin prefijo `sha256=`.",
        },
        formLeadSecret: {
          type: "apiKey",
          in: "header",
          name: "X-LeadScope-Secret",
          description:
            "Secreto compartido (`formLeadSecret`) configurado para los formularios de la empresa.",
        },
        formLeadBearer: {
          type: "http",
          scheme: "bearer",
          description:
            "Alternativa a `X-LeadScope-Secret`: envía `Authorization: Bearer <formLeadSecret>`.",
        },
      },
      schemas: {
        ErrorResponse: ERROR_RESPONSE_SCHEMA,
      },
    },
    paths,
  };
}
