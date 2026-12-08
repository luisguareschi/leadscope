import { describe, expect, it, vi } from "vitest";
import {
  fetchKapsoMessageHistory,
  KapsoHistoryError,
  MAX_RATE_LIMIT_WAIT_MS,
  PAGE_DELAY_MS,
  parseKapsoTime,
  RATE_LIMIT_BACKOFF_MS,
} from "../../src/integrations/whatsapp/kapso/kapso-history.js";

const PNID = "647015955153740";

type Page = { data: unknown[]; next?: string | null };

/** Serves `pages` in order and records every URL asked for. */
function kapsoPages(pages: Page[] | ((call: number) => Page)) {
  const urls: string[] = [];
  const mock = vi.fn(
    async (url: string | URL | Request, _init?: RequestInit) => {
      urls.push(String(url));
      const call = urls.length - 1;
      const page = typeof pages === "function" ? pages(call) : pages[call];
      if (!page) throw new Error(`unexpected request ${String(url)}`);
      return Response.json({
        data: page.data,
        paging: {
          cursors: { before: "b", after: page.next ?? null },
          next: page.next ?? null,
          previous: null,
        },
      });
    },
  );
  return { fetchImpl: mock as unknown as typeof fetch, urls, mock };
}

/** Shape from https://docs.kapso.ai/api/platform/v1/messages/list-messages. */
const item = (overrides: Record<string, unknown> = {}) => {
  const { kapso, ...rest } = overrides as { kapso?: Record<string, unknown> };
  return {
    id: `wamid.${Math.random().toString(36).slice(2)}`,
    timestamp: "1764000000",
    type: "text",
    from: "59899111222",
    text: { body: "Hola" },
    ...rest,
    kapso: {
      direction: "inbound",
      status: "delivered",
      origin: "cloud_api",
      phone_number: "59899111222",
      phone_number_id: PNID,
      whatsapp_conversation_id: "c63ced48-1283-4d55-8c8d-930f525aa0e5",
      contact_name: "Ana",
      ...kapso,
    },
  };
};

const sleep = vi.fn(async (_ms: number) => undefined);

const fetchHistory = (
  fetchImpl: typeof fetch,
  maxPages?: number,
  since?: Date,
) =>
  fetchKapsoMessageHistory(
    { apiKey: "kapso-key", baseUrl: "https://kapso.test", fetchImpl },
    { phoneNumberId: PNID, maxPages, since, sleep },
  );

/** Answers 429 for the calls in `limited` (0-based), else serves pages c1, c2, … forever. */
function rateLimitedKapso(
  limited: Set<number>,
  retryAfter?: string,
): { fetchImpl: typeof fetch; urls: string[] } {
  const urls: string[] = [];
  let page = 0;
  const fetchImpl = vi.fn(async (url: string | URL | Request) => {
    urls.push(String(url));
    if (limited.has(urls.length - 1))
      return Response.json(
        { error: "Too many requests" },
        {
          status: 429,
          headers: retryAfter ? { "Retry-After": retryAfter } : {},
        },
      );
    page += 1;
    return Response.json({
      data: [item({ id: `wamid.p${page}` })],
      paging: { next: `c${page + 1}` },
    });
  }) as unknown as typeof fetch;
  return { fetchImpl, urls };
}

describe("fetchKapsoMessageHistory", () => {
  it("follows paging.next as the after cursor until Kapso has no more pages", async () => {
    const kapso = kapsoPages([
      { data: [item({ id: "wamid.3" })], next: "c2" },
      { data: [item({ id: "wamid.2" })], next: "c3" },
      { data: [item({ id: "wamid.1" })], next: null },
    ]);
    const result = await fetchHistory(kapso.fetchImpl);
    expect(result.messages.map((m) => m.waMessageId)).toEqual([
      "wamid.3",
      "wamid.2",
      "wamid.1",
    ]);
    expect(result).toMatchObject({ pagesFetched: 3, truncated: false });
    const queries = kapso.urls.map((url) => new URL(url));
    expect(queries.map((url) => url.pathname)).toEqual(
      Array(3).fill("/platform/v1/whatsapp/messages"),
    );
    expect(queries.map((url) => url.searchParams.get("after"))).toEqual([
      null,
      "c2",
      "c3",
    ]);
    for (const url of queries) {
      expect(url.searchParams.get("phone_number_id")).toBe(PNID);
      expect(url.searchParams.get("limit")).toBe("100");
    }
    const headers = kapso.mock.mock.calls[0]![1]!.headers as Record<
      string,
      string
    >;
    expect(headers["X-API-Key"]).toBe("kapso-key");
  });

  it("reads the cursor out of a paging.next URL", async () => {
    const kapso = kapsoPages([
      {
        data: [item()],
        next: "https://kapso.test/platform/v1/whatsapp/messages?limit=100&after=abc",
      },
      { data: [item()], next: null },
    ]);
    await fetchHistory(kapso.fetchImpl);
    expect(new URL(kapso.urls[1]!).searchParams.get("after")).toBe("abc");
  });

  it("stops when Kapso hands back a cursor it already gave", async () => {
    const kapso = kapsoPages(() => ({ data: [item()], next: "same" }));
    const result = await fetchHistory(kapso.fetchImpl);
    expect(kapso.urls).toHaveLength(2);
    expect(result).toMatchObject({ pagesFetched: 2, truncated: false });
  });

  it("stops on an empty page even with a next cursor", async () => {
    const kapso = kapsoPages([{ data: [], next: "more" }]);
    const result = await fetchHistory(kapso.fetchImpl);
    expect(kapso.urls).toHaveLength(1);
    expect(result).toMatchObject({ pagesFetched: 1, truncated: false });
  });

  it("marks the result truncated when it stops at maxPages with more to read", async () => {
    const kapso = kapsoPages((call) => ({
      data: [item()],
      next: `c${call + 2}`,
    }));
    const result = await fetchHistory(kapso.fetchImpl, 2);
    expect(kapso.urls).toHaveLength(2);
    expect(result).toMatchObject({ pagesFetched: 2, truncated: true });
  });

  it("is not truncated when the last allowed page is the last page", async () => {
    const kapso = kapsoPages([
      { data: [item()], next: "c2" },
      { data: [item()], next: null },
    ]);
    const result = await fetchHistory(kapso.fetchImpl, 2);
    expect(result).toMatchObject({ pagesFetched: 2, truncated: false });
  });

  it("leaves out messages older than since and stops after a page with nothing newer", async () => {
    const at = (seconds: number) => String(seconds);
    const kapso = kapsoPages([
      {
        data: [
          item({ id: "wamid.new", timestamp: at(1_764_000_300) }),
          item({ id: "wamid.edge", timestamp: at(1_764_000_000) }),
        ],
        next: "c2",
      },
      {
        // A chat Kapso copied in at connection time, older than the window, among recent ones.
        data: [
          item({ id: "wamid.in", timestamp: at(1_764_000_100) }),
          item({ id: "wamid.backfill", timestamp: at(1_700_000_000) }),
          item({ id: "wamid.in.2", timestamp: at(1_764_000_050) }),
        ],
        next: "c3",
      },
      {
        data: [
          item({ id: "wamid.old", timestamp: at(1_763_999_999) }),
          item({ id: "wamid.older", timestamp: at(1_763_000_000) }),
        ],
        next: "c4",
      },
    ]);
    const result = await fetchHistory(
      kapso.fetchImpl,
      undefined,
      new Date(1_764_000_000_000),
    );
    expect(result.messages.map((m) => m.waMessageId)).toEqual([
      "wamid.new",
      "wamid.edge",
      "wamid.in",
      "wamid.in.2",
    ]);
    expect(kapso.urls).toHaveLength(3);
    expect(result).toMatchObject({ pagesFetched: 3, truncated: false });
  });

  it("pauses between pages", async () => {
    sleep.mockClear();
    const kapso = kapsoPages([
      { data: [item()], next: "c2" },
      { data: [item()], next: "c3" },
      { data: [item()], next: null },
    ]);
    await fetchHistory(kapso.fetchImpl);
    expect(sleep.mock.calls).toEqual([[PAGE_DELAY_MS], [PAGE_DELAY_MS]]);
  });

  it("waits out a 429 and asks for the same page again", async () => {
    sleep.mockClear();
    const kapso = rateLimitedKapso(new Set([1, 2]));
    const result = await fetchHistory(kapso.fetchImpl, 3);
    expect(result).toMatchObject({
      pagesFetched: 3,
      truncated: true,
      rateLimited: false,
    });
    expect(result.messages.map((m) => m.waMessageId)).toEqual([
      "wamid.p1",
      "wamid.p2",
      "wamid.p3",
    ]);
    const afters = kapso.urls.map((url) =>
      new URL(url).searchParams.get("after"),
    );
    expect(afters).toEqual([null, "c2", "c2", "c2", "c3"]);
    expect(sleep.mock.calls).toEqual([
      [PAGE_DELAY_MS],
      [RATE_LIMIT_BACKOFF_MS[0]],
      [RATE_LIMIT_BACKOFF_MS[1]],
      [PAGE_DELAY_MS],
    ]);
  });

  it("retries a page as many times as there are backoff steps", async () => {
    const steps = RATE_LIMIT_BACKOFF_MS.length;
    const limited = new Set(Array.from({ length: steps }, (_, i) => i + 1));
    const result = await fetchHistory(rateLimitedKapso(limited).fetchImpl, 2);
    expect(result).toMatchObject({ pagesFetched: 2, rateLimited: false });
  });

  it("keeps what it read once the waits add up past the run's budget", async () => {
    sleep.mockClear();
    // Every other request is refused with a 60 s Retry-After: each page needs one wait.
    const limited = new Set(Array.from({ length: 50 }, (_, i) => i * 2 + 1));
    const result = await fetchHistory(
      rateLimitedKapso(limited, "60").fetchImpl,
    );
    const waited = sleep.mock.calls
      .map(([ms]) => ms)
      .filter((ms) => ms !== PAGE_DELAY_MS)
      .reduce((sum, ms) => sum + ms, 0);
    expect(waited).toBeLessThanOrEqual(MAX_RATE_LIMIT_WAIT_MS);
    expect(result).toMatchObject({ pagesFetched: 3, rateLimited: true });
  });

  it("follows Kapso's Retry-After, capped at a minute", async () => {
    sleep.mockClear();
    await fetchHistory(rateLimitedKapso(new Set([1]), "3").fetchImpl, 2);
    expect(sleep.mock.calls).toContainEqual([3_000]);
    sleep.mockClear();
    await fetchHistory(rateLimitedKapso(new Set([1]), "600").fetchImpl, 2);
    expect(sleep.mock.calls).toContainEqual([60_000]);
  });

  it("keeps the pages it read when Kapso still answers 429 after every retry", async () => {
    const retries = RATE_LIMIT_BACKOFF_MS.length;
    const limited = new Set(
      Array.from({ length: retries + 1 }, (_, i) => i + 2),
    );
    const result = await fetchHistory(rateLimitedKapso(limited).fetchImpl);
    expect(result).toMatchObject({
      pagesFetched: 2,
      truncated: false,
      rateLimited: true,
    });
    expect(result.messages.map((m) => m.waMessageId)).toEqual([
      "wamid.p1",
      "wamid.p2",
    ]);
  });

  it("fails as rate limited when Kapso refuses even the first page", async () => {
    const limited = new Set(
      Array.from({ length: RATE_LIMIT_BACKOFF_MS.length + 1 }, (_, i) => i),
    );
    await expect(
      fetchHistory(rateLimitedKapso(limited).fetchImpl),
    ).rejects.toMatchObject({ status: 429, code: "kapso_rate_limited" });
  });

  it("reads inbound and outbound messages with the contact on the right side, and which came from the Business App", async () => {
    const kapso = kapsoPages([
      {
        data: [
          item({
            id: "wamid.out",
            from: "59829000000",
            to: "59899111222",
            text: { body: " Te escribo por tu consulta " },
            kapso: {
              direction: "outbound",
              status: "read",
              origin: "business_app",
              phone_number: "59899111222",
            },
          }),
          item({
            id: "wamid.pending",
            from: "59829000000",
            to: "59899111222",
            kapso: { direction: "outbound", status: "pending" },
          }),
          item({
            id: "wamid.in",
            timestamp: "1764000000",
            kapso: { username: "@ana.uy" },
          }),
        ],
      },
    ]);
    const { messages, skipped } = await fetchHistory(kapso.fetchImpl);
    expect(skipped).toBe(0);
    expect(messages).toEqual([
      {
        waMessageId: "wamid.out",
        direction: "outbound",
        phone: "59899111222",
        bsuid: null,
        username: null,
        contactName: "Ana",
        type: "text",
        body: "Te escribo por tu consulta",
        mediaMimeType: null,
        mediaFileName: null,
        status: "read",
        fromWhatsappApp: true,
        sentAt: new Date(1764000000 * 1000),
      },
      expect.objectContaining({
        waMessageId: "wamid.pending",
        status: null,
        fromWhatsappApp: false,
      }),
      {
        waMessageId: "wamid.in",
        direction: "inbound",
        phone: "59899111222",
        bsuid: null,
        username: "ana.uy",
        contactName: "Ana",
        type: "text",
        body: "Hola",
        mediaMimeType: null,
        mediaFileName: null,
        status: null,
        fromWhatsappApp: false,
        sentAt: new Date(1764000000 * 1000),
      },
    ]);
  });

  it("keeps BSUID-only messages in both directions", async () => {
    const kapso = kapsoPages([
      {
        data: [
          item({
            id: "wamid.bsuid-in",
            from: undefined,
            from_user_id: "CO.1602439504987482",
            kapso: { phone_number: null },
          }),
          item({
            id: "wamid.bsuid-out",
            from: "59829000000",
            to: undefined,
            to_user_id: "CO.1602439504987482",
            kapso: { direction: "outbound", phone_number: null },
          }),
          item({
            id: "wamid.recipient",
            from: "59829000000",
            to: undefined,
            recipient: "CO.999",
            kapso: { direction: "outbound", phone_number: null },
          }),
        ],
      },
    ]);
    const { messages } = await fetchHistory(kapso.fetchImpl);
    expect(
      messages.map(({ waMessageId, phone, bsuid }) => ({
        waMessageId,
        phone,
        bsuid,
      })),
    ).toEqual([
      {
        waMessageId: "wamid.bsuid-in",
        phone: null,
        bsuid: "CO.1602439504987482",
      },
      {
        waMessageId: "wamid.bsuid-out",
        phone: null,
        bsuid: "CO.1602439504987482",
      },
      { waMessageId: "wamid.recipient", phone: null, bsuid: "CO.999" },
    ]);
  });

  it("uses Kapso's transcript for audio and keeps attachment details without downloading them", async () => {
    const kapso = kapsoPages([
      {
        data: [
          item({
            id: "wamid.audio",
            type: "audio",
            text: undefined,
            audio: { id: "media-1", mime_type: "audio/ogg" },
            kapso: {
              transcript: { text: " Busco un dos dormitorios " },
              media_url: "https://kapso.test/media/1",
            },
          }),
          item({
            id: "wamid.image",
            type: "image",
            text: undefined,
            image: { id: "media-2", mime_type: "image/jpeg", caption: "Esta" },
            kapso: {
              media_data: {
                url: "https://kapso.test/media/2",
                content_type: "image/jpeg",
                filename: "foto.jpg",
              },
            },
          }),
          item({
            id: "wamid.doc",
            type: "document",
            text: undefined,
            from: "59829000000",
            to: "59899111222",
            document: {
              id: "media-3",
              mime_type: "application/pdf",
              filename: "Precios.pdf",
            },
            kapso: { direction: "outbound", status: "delivered" },
          }),
        ],
      },
    ]);
    const { messages } = await fetchHistory(kapso.fetchImpl);
    expect(messages).toMatchObject([
      {
        type: "audio",
        body: "Busco un dos dormitorios",
        mediaMimeType: "audio/ogg",
      },
      {
        type: "image",
        body: "Esta",
        mediaMimeType: "image/jpeg",
        mediaFileName: "foto.jpg",
      },
      {
        direction: "outbound",
        type: "document",
        body: "",
        mediaMimeType: "application/pdf",
        mediaFileName: "Precios.pdf",
      },
    ]);
    // Only the list itself: no media was fetched.
    expect(kapso.urls).toHaveLength(1);
  });

  it("falls back to kapso.content for templates and empty text", async () => {
    const kapso = kapsoPages([
      {
        data: [
          item({
            id: "wamid.template",
            type: "template",
            text: undefined,
            from: "59829000000",
            to: "59899111222",
            kapso: {
              direction: "outbound",
              content: "¡Hola! Gracias por escribirnos.",
            },
          }),
          item({
            id: "wamid.interactive",
            type: "interactive",
            text: undefined,
            interactive: { type: "button" },
            from: "59829000000",
            to: "59899111222",
            kapso: { direction: "outbound", content: "¿Te llamamos?" },
          }),
        ],
      },
    ]);
    const { messages } = await fetchHistory(kapso.fetchImpl);
    expect(messages).toMatchObject([
      { type: "template", body: "¡Hola! Gracias por escribirnos." },
      { type: "text", body: "¿Te llamamos?" },
    ]);
  });

  it("ignores reactions, system messages, other numbers and unknown directions", async () => {
    const kapso = kapsoPages([
      {
        data: [
          item({ type: "reaction", text: undefined }),
          item({ type: "system", text: undefined }),
          item({ kapso: { phone_number_id: "another-number" } }),
          item({ kapso: { direction: "internal" } }),
          item({ id: "wamid.kept" }),
        ],
      },
    ]);
    const result = await fetchHistory(kapso.fetchImpl);
    expect(result.messages.map((m) => m.waMessageId)).toEqual(["wamid.kept"]);
    expect(result.skipped).toBe(0);
  });

  it("skips messages with no contact id or no valid time", async () => {
    const kapso = kapsoPages([
      {
        data: [
          item({ from: undefined, kapso: { phone_number: null } }),
          item({ timestamp: "not a date" }),
          { id: 42 },
          item({ id: "wamid.kept" }),
        ],
      },
    ]);
    const result = await fetchHistory(kapso.fetchImpl);
    expect(result.messages.map((m) => m.waMessageId)).toEqual(["wamid.kept"]);
    expect(result.skipped).toBe(3);
  });

  it.each([
    [401, "kapso_unauthorized", "Kapso rechazó la clave de API"],
    [404, "kapso_not_found", "Kapso no encuentra ese Phone number ID"],
    [429, "kapso_rate_limited", "Kapso limita las consultas"],
    [500, "kapso_error", "Kapso respondió 500 al pedir el historial: boom"],
  ])(
    "turns Kapso's %i into a Spanish KapsoHistoryError",
    async (status, code, message) => {
      const fetchImpl = vi.fn(async () =>
        Response.json({ error: "boom" }, { status }),
      ) as unknown as typeof fetch;
      const error = await fetchHistory(fetchImpl).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(KapsoHistoryError);
      expect(error).toMatchObject({ status, code });
      expect((error as Error).message).toContain(message);
    },
  );

  it("reports a network failure as unreachable", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(fetchHistory(fetchImpl)).rejects.toMatchObject({
      status: 0,
      code: "kapso_unreachable",
      message: "No se pudo conectar con Kapso.",
    });
  });

  it("normalizes interactive nfm_reply forms and ad referral", async () => {
    const kapso = kapsoPages([
      {
        data: [
          item({
            id: "wamid.flow.hist",
            type: "interactive",
            text: undefined,
            interactive: {
              type: "nfm_reply",
              nfm_reply: {
                name: "flow",
                body: "Sent",
                response_json: JSON.stringify({
                  flow_token: "secret",
                  screen_0_Nombre_0: "Ana",
                  screen_0_Presupuesto_total_USD_1: "180.000",
                }),
              },
            },
            referral: {
              source_type: "ad",
              headline: "Altamira Libertad",
            },
          }),
        ],
      },
    ]);
    const result = await fetchHistory(kapso.fetchImpl);
    expect(result.messages).toMatchObject([
      {
        waMessageId: "wamid.flow.hist",
        type: "text",
        body: [
          "Formulario de WhatsApp:",
          "- Nombre: Ana",
          "- Presupuesto total USD: 180.000",
          "",
          "[Anuncio: Altamira Libertad]",
        ].join("\n"),
      },
    ]);
  });

  it("rejects a page that is not Kapso's list shape", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({ messages: [] }),
    ) as unknown as typeof fetch;
    await expect(fetchHistory(fetchImpl)).rejects.toMatchObject({
      code: "kapso_bad_response",
    });
  });
});

describe("parseKapsoTime", () => {
  it("reads unix seconds, unix milliseconds and ISO dates", () => {
    expect(parseKapsoTime("1764000000")).toEqual(new Date(1764000000_000));
    expect(parseKapsoTime(1764000000)).toEqual(new Date(1764000000_000));
    expect(parseKapsoTime(1764000000123)).toEqual(new Date(1764000000123));
    expect(parseKapsoTime("2026-11-24T15:00:00Z")).toEqual(
      new Date("2026-11-24T15:00:00Z"),
    );
  });

  it("returns null for anything else", () => {
    expect(parseKapsoTime(undefined)).toBeNull();
    expect(parseKapsoTime("")).toBeNull();
    expect(parseKapsoTime("0")).toBeNull();
    expect(parseKapsoTime("yesterday")).toBeNull();
  });
});
