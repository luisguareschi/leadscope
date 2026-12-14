import { z } from "zod";
import { COMPANY_ID_HEADER } from "../http/company-access.js";
import { KAPSO_SIGNATURE_HEADER } from "../integrations/whatsapp/kapso/kapso-signature.js";
import { errorResponseSchema } from "./shared-schemas.js";
import type {
  AuthScheme,
  BodyContentType,
  EndpointSpec,
  TagName,
} from "./types.js";

type JsonObject = Record<string, unknown>;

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

function toJsonSchema(schema: z.ZodType, io: "input" | "output"): JsonObject {
  const raw = z.toJSONSchema(schema, { io, unrepresentable: "any" });
  return stripDollarSchema(raw) as JsonObject;
}

function extractParameters(
  schema: z.ZodObject<z.ZodRawShape>,
  location: "path" | "query" | "header",
): JsonObject[] {
  const json = toJsonSchema(schema, "input");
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
  spec: EndpointSpec,
): Record<string, { description: string; content: typeof errorJsonContent }> {
  const defaults: Record<
    string,
    { description: string; content: typeof errorJsonContent }
  > = {};

  const hasInput = Boolean(
    spec.params || spec.query || spec.headers || spec.body || spec.bodies,
  );
  if (hasInput) {
    defaults["400"] = {
      description: "Parámetros o cuerpo de solicitud inválidos.",
      content: errorJsonContent,
    };
  }

  switch (spec.auth) {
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

function capitalize(segment: string): string {
  return segment
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

function buildOperationId(method: string, path: string): string {
  const segments = path.split("/").filter(Boolean);
  if (segments.length === 0) return `${method}Root`;
  const parts = segments.map((segment) => {
    if (segment.startsWith("{") && segment.endsWith("}")) {
      return `By${capitalize(segment.slice(1, -1))}`;
    }
    return capitalize(segment);
  });
  return `${method}${parts.join("")}`;
}

function buildRequestBody(spec: EndpointSpec): JsonObject | undefined {
  if (spec.bodies) {
    const content: JsonObject = {};
    for (const [contentType, entry] of Object.entries(spec.bodies)) {
      if (!entry) continue;
      content[contentType] = {
        schema: toJsonSchema(entry.schema, "input"),
      };
    }
    if (Object.keys(content).length === 0) return undefined;
    return {
      required: spec.bodyRequired ?? true,
      ...(spec.bodyDescription ? { description: spec.bodyDescription } : {}),
      content,
    };
  }
  if (!spec.body) return undefined;
  const contentType: BodyContentType =
    spec.body.contentType ?? "application/json";
  return {
    required: spec.body.required ?? true,
    ...(spec.body.description ? { description: spec.body.description } : {}),
    content: {
      [contentType]: {
        schema: toJsonSchema(spec.body.schema, "input"),
      },
    },
  };
}

function buildResponses(spec: EndpointSpec): JsonObject {
  const responses: JsonObject = { ...defaultErrorResponses(spec) };

  for (const [statusCode, response] of Object.entries(spec.responses)) {
    const entry: JsonObject = { description: response.description };
    if (response.schema) {
      const contentType = response.contentType ?? "application/json";
      entry.content = {
        [contentType]: {
          schema: toJsonSchema(response.schema, "output"),
        },
      };
    } else if (response.contentType) {
      entry.content = {
        [response.contentType]: {
          schema: { type: "string", format: "binary" },
        },
      };
    }
    responses[statusCode] = entry;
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

export function buildOpenApiDocument(
  specs: readonly EndpointSpec[],
  options: { serverUrl?: string } = {},
): OpenApiDocument {
  const serverUrl = options.serverUrl ?? "http://localhost:3001";
  const paths: Record<string, Record<string, JsonObject>> = {};
  const usedOperationIds = new Set<string>();

  for (const spec of specs) {
    const pathItem = (paths[spec.path] ??= {});
    if (pathItem[spec.method]) {
      throw new Error(
        `Duplicate OpenAPI endpoint: ${spec.method.toUpperCase()} ${spec.path}`,
      );
    }

    const operationId = buildOperationId(spec.method, spec.path);
    if (usedOperationIds.has(operationId)) {
      throw new Error(`Duplicate OpenAPI operationId: ${operationId}`);
    }
    usedOperationIds.add(operationId);

    const parameters: JsonObject[] = [
      ...(spec.params ? extractParameters(spec.params, "path") : []),
      ...(spec.query ? extractParameters(spec.query, "query") : []),
      ...(spec.headers ? extractParameters(spec.headers, "header") : []),
    ];

    const requestBody = buildRequestBody(spec);

    const operation: JsonObject = {
      operationId,
      tags: [spec.tag],
      summary: spec.summary,
      ...(spec.description ? { description: spec.description } : {}),
      security: securityFor(spec.auth),
      ...(parameters.length > 0 ? { parameters } : {}),
      ...(requestBody ? { requestBody } : {}),
      responses: buildResponses(spec),
    };

    pathItem[spec.method] = operation;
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
        ErrorResponse: toJsonSchema(errorResponseSchema, "output"),
      },
    },
    paths,
  };
}
