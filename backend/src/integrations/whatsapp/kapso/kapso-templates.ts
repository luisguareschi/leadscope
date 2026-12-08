import type { IntegrationCheck } from "../../integration-check.js";
import { parseMetaTemplate, type WhatsAppTemplate } from "../templates.js";
import {
  KAPSO_WHATSAPP_API_VERSION,
  kapsoErrorOf,
  kapsoRequest,
  type KapsoClientOptions,
  type KapsoResponse,
} from "./kapso-api.js";

type KapsoTemplate = { name?: string; language?: string; status?: string };

const LABEL = "Plantilla de bienvenida";

function failure(response: KapsoResponse, what: string): string {
  if (response.status === 401)
    return "Kapso rechazó la clave de API. Revísala en WhatsApp (Kapso).";
  if (response.status === 404)
    return "Kapso no encuentra el número de esta empresa. Revisa el Phone number ID en WhatsApp (Kapso).";
  if (response.status === 429)
    return "Kapso limita estas pruebas por minuto. Prueba de nuevo en un rato.";
  return `Kapso respondió ${response.status} al pedir ${what}: ${kapsoErrorOf(response).message}`;
}

const STATUS_TEXT: Record<string, string> = {
  PENDING: "está en revisión en Meta",
  REJECTED: "fue rechazada por Meta",
  PAUSED: "está pausada por Meta",
  DISABLED: "está desactivada por Meta",
};

const MISSING_ACCOUNT =
  "Kapso no informa la cuenta de WhatsApp Business de este número, así que no se pueden leer sus plantillas.";

type WabaLookup =
  | { ok: true; wabaId: string }
  | { ok: false; reason: "unreachable" }
  | { ok: false; reason: "missing" }
  | { ok: false; reason: "http"; response: KapsoResponse };

/** Get phone number (`/platform/v1/whatsapp/phone_numbers/{id}`) gives the number's account id. */
async function resolveWabaId(
  options: KapsoClientOptions,
  phoneNumberId: string,
): Promise<WabaLookup> {
  let number: KapsoResponse;
  try {
    number = await kapsoRequest(
      options,
      `/platform/v1/whatsapp/phone_numbers/${encodeURIComponent(phoneNumberId)}`,
    );
  } catch {
    return { ok: false, reason: "unreachable" };
  }
  if (!number.ok) return { ok: false, reason: "http", response: number };
  const waba = (number.json as { data?: { business_account_id?: unknown } })
    .data?.business_account_id;
  if (typeof waba !== "string" || !waba)
    return { ok: false, reason: "missing" };
  return { ok: true, wabaId: waba };
}

/**
 * Looks the welcome template up in the number's WhatsApp Business Account through Kapso. Only
 * reads: the number's account id, then List message templates
 * (`/meta/whatsapp/<v>/{waba}/message_templates?name=`). Nothing is sent.
 */
export async function checkWelcomeTemplate(
  options: KapsoClientOptions,
  phoneNumberId: string,
  template: { name: string; language: string },
): Promise<IntegrationCheck> {
  const lookup = await resolveWabaId(options, phoneNumberId);
  if (!lookup.ok)
    return {
      id: "template",
      status: "error",
      label: LABEL,
      detail:
        lookup.reason === "unreachable"
          ? "No se pudo conectar con Kapso."
          : lookup.reason === "missing"
            ? MISSING_ACCOUNT
            : failure(lookup.response, "el número"),
    };
  const waba = lookup.wabaId;

  let listed: KapsoResponse;
  try {
    const query = new URLSearchParams({ name: template.name, limit: "100" });
    listed = await kapsoRequest(
      options,
      `/meta/whatsapp/${KAPSO_WHATSAPP_API_VERSION}/${encodeURIComponent(waba)}/message_templates?${query}`,
    );
  } catch {
    return {
      id: "template",
      status: "error",
      label: LABEL,
      detail: "No se pudo conectar con Kapso.",
    };
  }
  if (!listed.ok)
    return {
      id: "template",
      status: "error",
      label: LABEL,
      detail: failure(listed, "las plantillas"),
    };
  const sameName = (
    (listed.json as { data?: KapsoTemplate[] }).data ?? []
  ).filter((item) => item.name === template.name);
  const match = sameName.find((item) => item.language === template.language);
  if (!match) {
    const languages = sameName
      .map((item) => item.language)
      .filter((value): value is string => Boolean(value));
    return {
      id: "template",
      status: "error",
      label: LABEL,
      detail: languages.length
        ? `${template.name} existe en ${languages.join(", ")}, pero no en ${template.language}. Corrige el idioma de la plantilla.`
        : `No hay una plantilla ${template.name} en la cuenta de WhatsApp de este número. Revisa el nombre exacto en Kapso o en Meta.`,
    };
  }
  if (match.status !== "APPROVED")
    return {
      id: "template",
      status: "error",
      label: LABEL,
      detail: match.status
        ? `${template.name} (${template.language}) ${STATUS_TEXT[match.status] ?? `tiene el estado ${match.status}`}. Solo se puede enviar una plantilla aprobada.`
        : `Kapso no informa si ${template.name} (${template.language}) está aprobada. Revísala en Kapso o en Meta y prueba de nuevo.`,
    };
  return {
    id: "template",
    status: "ok",
    label: LABEL,
    detail: `${template.name} (${template.language}) está aprobada en Meta.`,
  };
}

export type KapsoTemplatesErrorKind =
  | "unreachable"
  | "unauthorized"
  | "not_found"
  | "rate_limited"
  | "missing_account"
  | "api_error";

/** Why Kapso could not list the templates, with a reason in Spanish for the panel. */
export class KapsoTemplatesError extends Error {
  constructor(
    readonly kind: KapsoTemplatesErrorKind,
    message: string,
  ) {
    super(message);
  }
}

function templatesErrorOf(response: KapsoResponse): KapsoTemplatesError {
  if (response.status === 401)
    return new KapsoTemplatesError(
      "unauthorized",
      "Kapso rechazó la clave de API. Revísala en Configuración → Integraciones → WhatsApp (Kapso).",
    );
  if (response.status === 404)
    return new KapsoTemplatesError(
      "not_found",
      "Kapso no encuentra el número de esta empresa. Revisa el Phone number ID en WhatsApp (Kapso).",
    );
  if (response.status === 429)
    return new KapsoTemplatesError(
      "rate_limited",
      "Kapso está limitando las consultas. Prueba de nuevo en un minuto.",
    );
  return new KapsoTemplatesError(
    "api_error",
    `Kapso respondió ${response.status} al pedir las plantillas: ${kapsoErrorOf(response).message}`,
  );
}

const TEMPLATES_PAGE_SIZE = 100;
const MAX_TEMPLATE_PAGES = 5;

type TemplatesPage = {
  data?: unknown;
  paging?: { cursors?: { after?: unknown }; next?: unknown };
};

async function resolveWabaOrThrow(
  options: KapsoClientOptions,
  phoneNumberId: string,
): Promise<string> {
  const lookup = await resolveWabaId(options, phoneNumberId);
  if (lookup.ok) return lookup.wabaId;
  if (lookup.reason === "unreachable")
    throw new KapsoTemplatesError(
      "unreachable",
      "No se pudo conectar con Kapso para leer las plantillas.",
    );
  if (lookup.reason === "missing")
    throw new KapsoTemplatesError("missing_account", MISSING_ACCOUNT);
  throw templatesErrorOf(lookup.response);
}

const STATUS_ORDER: Record<string, number> = {
  APPROVED: 0,
  PENDING: 1,
  PAUSED: 2,
  REJECTED: 3,
  DISABLED: 4,
};

const statusRank = (status: string): number => STATUS_ORDER[status] ?? 5;

/**
 * The number's templates, read through Kapso's mirror of Meta's List message templates
 * (`/meta/whatsapp/<v>/{waba}/message_templates`), up to `MAX_TEMPLATE_PAGES` pages. Defaults to
 * `status=APPROVED`; set `includeAll` to include pending, paused, rejected, and disabled templates
 * for Configuración. Only reads. Throws `KapsoTemplatesError`.
 */
export async function listApprovedKapsoTemplates(
  options: KapsoClientOptions,
  phoneNumberId: string,
  { includeAll = false }: { includeAll?: boolean } = {},
): Promise<WhatsAppTemplate[]> {
  const wabaId = await resolveWabaOrThrow(options, phoneNumberId);
  const byKey = new Map<string, WhatsAppTemplate>();
  const seenCursors = new Set<string>();
  let after: string | null = null;
  for (let page = 0; page < MAX_TEMPLATE_PAGES; page += 1) {
    const query = new URLSearchParams({
      limit: String(TEMPLATES_PAGE_SIZE),
      ...(includeAll ? {} : { status: "APPROVED" }),
    });
    if (after) query.set("after", after);
    let response: KapsoResponse;
    try {
      response = await kapsoRequest(
        options,
        `/meta/whatsapp/${KAPSO_WHATSAPP_API_VERSION}/${encodeURIComponent(wabaId)}/message_templates?${query}`,
      );
    } catch {
      throw new KapsoTemplatesError(
        "unreachable",
        "No se pudo conectar con Kapso para leer las plantillas.",
      );
    }
    if (!response.ok) throw templatesErrorOf(response);
    const { data, paging } = (response.json ?? {}) as TemplatesPage;
    const items = Array.isArray(data) ? (data as unknown[]) : [];
    for (const item of items) {
      if (
        !includeAll &&
        (item as { status?: unknown } | null)?.status !== "APPROVED"
      )
        continue;
      const template = parseMetaTemplate(item);
      if (template)
        byKey.set(`${template.name}:${template.language}`, template);
    }
    const next = paging?.cursors?.after;
    // Meta drops `next` on the last page; a full page without it may still have more.
    const more =
      (typeof paging?.next === "string" && paging.next.length > 0) ||
      items.length >= TEMPLATES_PAGE_SIZE;
    if (typeof next !== "string" || !next || seenCursors.has(next) || !more)
      break;
    seenCursors.add(next);
    after = next;
  }
  return [...byKey.values()].sort(
    (a, b) =>
      statusRank(a.status) - statusRank(b.status) ||
      a.name.localeCompare(b.name) ||
      a.language.localeCompare(b.language),
  );
}

/**
 * Looks up one approved template by exact name and language in a single Kapso query, so sending a
 * template never scans every page of the WABA's templates. Only reads. Throws `KapsoTemplatesError`.
 */
export async function findApprovedKapsoTemplate(
  options: KapsoClientOptions,
  phoneNumberId: string,
  target: { name: string; language: string },
): Promise<WhatsAppTemplate | null> {
  const wabaId = await resolveWabaOrThrow(options, phoneNumberId);
  const query = new URLSearchParams({
    name: target.name,
    status: "APPROVED",
    limit: String(TEMPLATES_PAGE_SIZE),
  });
  let response: KapsoResponse;
  try {
    response = await kapsoRequest(
      options,
      `/meta/whatsapp/${KAPSO_WHATSAPP_API_VERSION}/${encodeURIComponent(wabaId)}/message_templates?${query}`,
    );
  } catch {
    throw new KapsoTemplatesError(
      "unreachable",
      "No se pudo conectar con Kapso para leer las plantillas.",
    );
  }
  if (!response.ok) throw templatesErrorOf(response);
  const { data } = (response.json ?? {}) as TemplatesPage;
  const items = Array.isArray(data) ? (data as unknown[]) : [];
  for (const item of items) {
    if ((item as { status?: unknown } | null)?.status !== "APPROVED") continue;
    const template = parseMetaTemplate(item);
    if (
      template &&
      template.name === target.name &&
      template.language === target.language
    ) {
      return template;
    }
  }
  return null;
}
