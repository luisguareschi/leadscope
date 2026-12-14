import {
  buildOpenApiDocument as buildDocument,
  type OpenApiDocument,
} from "./build-document.js";
import { integrationsWhatsappSpecs } from "./specs/integrations-whatsapp.js";
import { knowledgeSpecs } from "./specs/knowledge.js";
import { mePushSpecs } from "./specs/me-push.js";
import { metricsCompaniesSpecs } from "./specs/metrics-companies.js";
import { publicSpecs } from "./specs/public.js";
import { settingsSecretsSpecs } from "./specs/settings-secrets.js";
import { threadsSpecs } from "./specs/threads.js";
import type { EndpointSpec } from "./types.js";

export const ALL_ENDPOINT_SPECS: readonly EndpointSpec[] = [
  ...publicSpecs,
  ...mePushSpecs,
  ...threadsSpecs,
  ...knowledgeSpecs,
  ...settingsSecretsSpecs,
  ...integrationsWhatsappSpecs,
  ...metricsCompaniesSpecs,
];

export function buildOpenApiDocument(options?: {
  serverUrl?: string;
}): OpenApiDocument {
  return buildDocument(ALL_ENDPOINT_SPECS, options);
}

export type { OpenApiDocument };
export type { AuthScheme, EndpointSpec, HttpMethod, TagName } from "./types.js";
