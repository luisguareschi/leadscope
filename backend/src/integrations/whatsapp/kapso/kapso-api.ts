/**
 * Kapso's two APIs share one project API key, sent as `X-API-Key`
 * (https://docs.kapso.ai/api/introduction). The WhatsApp API mirrors Meta's Graph API under
 * `/meta/whatsapp/<version>`; the Platform API manages numbers and webhooks under `/platform/v1`.
 */
export const KAPSO_API_BASE_URL = "https://api.kapso.ai";
export const KAPSO_WHATSAPP_API_VERSION = "v24.0";

export type KapsoClientOptions = {
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
};

export type KapsoResponse = {
  status: number;
  ok: boolean;
  json: unknown;
  /** How long Kapso asked us to wait (`Retry-After`), when it said. */
  retryAfterMs: number | null;
};

/** `Retry-After` is either seconds or an HTTP date. */
function retryAfterMsOf(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return seconds >= 0 ? seconds * 1000 : null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : null;
}

export async function kapsoRequest(
  options: KapsoClientOptions,
  path: string,
  init: { method?: "GET" | "POST"; body?: unknown; timeoutMs?: number } = {},
): Promise<KapsoResponse> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const baseUrl = (options.baseUrl ?? KAPSO_API_BASE_URL).replace(/\/$/, "");
  const response = await fetchImpl(`${baseUrl}${path}`, {
    method: init.method ?? "GET",
    headers: {
      "X-API-Key": options.apiKey,
      ...(init.body === undefined
        ? {}
        : { "Content-Type": "application/json" }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(init.timeoutMs ?? 15_000),
  });
  const json: unknown = await response.json().catch(() => ({}));
  return {
    status: response.status,
    ok: response.ok,
    json,
    retryAfterMs: retryAfterMsOf(response.headers.get("retry-after")),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function errorCodeOf(value: unknown): number | string | undefined {
  return typeof value === "number" || typeof value === "string"
    ? value
    : undefined;
}

/**
 * Kapso returns Meta-style errors (`{ error: { message, code } }`) from the WhatsApp API and
 * plain ones (`{ error: "…", code: "insufficient_credits" }`) for its own checks.
 */
export function kapsoErrorOf(
  response: Pick<KapsoResponse, "status" | "json">,
): {
  message: string;
  code?: number | string;
} {
  const json = isRecord(response.json) ? response.json : {};
  const topCode = errorCodeOf(json.code);
  const plainError = nonEmptyString(json.error);
  if (plainError) {
    return { message: plainError, code: topCode };
  }
  const errorObj = isRecord(json.error) ? json.error : undefined;
  const errorData = isRecord(errorObj?.error_data)
    ? errorObj.error_data
    : undefined;
  const base =
    nonEmptyString(errorObj?.message) ??
    nonEmptyString(json.message) ??
    `Kapso returned ${response.status}`;
  const detail =
    nonEmptyString(errorData?.details) ??
    nonEmptyString(errorObj?.error_user_msg);
  const message =
    detail && !base.includes(detail) ? `${base}: ${detail}` : base;
  return {
    message,
    code: errorCodeOf(errorObj?.code) ?? topCode,
  };
}
