import type { z } from "zod";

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
  schema: z.ZodType;
  description?: string;
  required?: boolean;
};

export type MultiBodyEntry = {
  schema: z.ZodType;
  description?: string;
};

export type ResponseSpec = {
  description: string;
  schema?: z.ZodType;
  contentType?: string;
};

export interface EndpointSpec {
  method: HttpMethod;
  /** OpenAPI path using `{param}` placeholders, e.g. `/internal/threads/{id}`. */
  path: string;
  tag: TagName;
  /** Concise Spanish summary using neutral Spanish (tú / infinitive). */
  summary: string;
  description?: string;
  auth: AuthScheme;
  params?: z.ZodObject<z.ZodRawShape>;
  query?: z.ZodObject<z.ZodRawShape>;
  headers?: z.ZodObject<z.ZodRawShape>;
  body?: BodySpec;
  /** Multiple accepted request body media types (e.g. JSON and multipart/form-data). */
  bodies?: Partial<Record<BodyContentType, MultiBodyEntry>>;
  bodyDescription?: string;
  bodyRequired?: boolean;
  responses: Record<number, ResponseSpec>;
}
