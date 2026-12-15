import type { z } from "zod";

export type JsonObject = Record<string, unknown>;

export type AuthScheme =
  | "none"
  | "kapsoWebhook"
  | "formLeadSecret"
  | "bearerSession"
  | "companyAccess"
  | "platformAdmin";

export type TagName =
  | "Health"
  | "Webhooks"
  | "Session"
  | "Push"
  | "Threads"
  | "Knowledge"
  | "Settings"
  | "Secrets"
  | "WhatsApp"
  | "Integrations"
  | "Assistant Test"
  | "Metrics"
  | "Companies"
  | "Operators";

export type HttpMethod = "get" | "post" | "put" | "patch" | "delete";

export type BodyContentType = "application/json" | "multipart/form-data";

export type BodySpec = {
  contentType?: BodyContentType;
  schema?: z.ZodType;
  /** Multipart binary file field name merged into the OpenAPI multipart schema. */
  fileField?: string;
  /** Whether `fileField` is required in the multipart body (defaults to true when `fileField` is set). */
  fileRequired?: boolean;
  fileDescription?: string;
  description?: string;
  required?: boolean;
};

export type MultiBodyEntry = {
  schema?: z.ZodType;
  /** Multipart binary file field name merged into the OpenAPI multipart schema. */
  fileField?: string;
  /** Whether `fileField` is required in the multipart body (defaults to true when `fileField` is set). */
  fileRequired?: boolean;
  fileDescription?: string;
  description?: string;
};

export type MountMeta = {
  prefix: string;
  tag?: TagName;
  auth?: AuthScheme;
};

export type EndpointSpecMeta = {
  operationId: string;
  /** Concise Spanish summary using neutral Spanish (tú / infinitive). */
  summary: string;
  description?: string;
  tag?: TagName;
  auth?: AuthScheme;
  params?: z.ZodType;
  query?: z.ZodType;
  headers?: z.ZodType;
  body?: BodySpec | z.ZodType;
  /** Multiple accepted request body media types (e.g. JSON and multipart/form-data). */
  bodies?: Partial<Record<BodyContentType, MultiBodyEntry>>;
  bodyDescription?: string;
  bodyRequired?: boolean;
  statuses: readonly number[];
  responseContentType?: string;
  responseDescription?: string;
  isRaw?: boolean;
};

export type DiscoveredEndpoint = {
  method: HttpMethod;
  /** OpenAPI path using `{param}` placeholders, e.g. `/internal/threads/{id}`. */
  path: string;
  meta: EndpointSpecMeta;
  inheritedTag?: TagName;
  inheritedAuth?: AuthScheme;
};
