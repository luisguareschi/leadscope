import { describe, expect, it, vi } from "vitest";
import { parseCompanyConfig } from "../../src/companies/company-config.js";
import {
  InvalidModelOutputError,
  createAnthropicClient,
} from "../../src/llm/anthropic.js";
import {
  FALLBACK_CLAUDE_MODELS,
  defaultEffortForModel,
  listClaudeModels,
  modelSupportsEffort,
  modelSupportsForcedToolChoice,
} from "../../src/llm/claude-models.js";
import type { CompleteInput } from "../../src/llm/types.js";
import { baseConfig } from "../support/harness.js";

const input: CompleteInput = {
  model: "claude-haiku-4-5",
  temperature: 0.4,
  timeoutMs: 10_000,
  system: "SYSTEM PROMPT",
  turnContext: "TURN CONTEXT",
  messages: [{ role: "user", content: "Hola, busco 2 dormitorios" }],
  scenario: {
    thread: {
      state: "greeting",
      collected: {},
      summary: null,
      callTime: null,
      name: null,
      source: "whatsapp",
    },
    config: parseCompanyConfig(baseConfig),
    companyName: "Constructora Test",
    documents: [],
  },
};

function messageResponse(toolInput: unknown) {
  return Response.json({
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-haiku-4-5-20251001",
    stop_reason: "tool_use",
    stop_sequence: null,
    content: [
      {
        type: "tool_use",
        id: "toolu_1",
        name: "submit_turn",
        input: toolInput,
      },
    ],
    usage: {
      input_tokens: 1200,
      output_tokens: 80,
      cache_read_input_tokens: 1000,
      cache_creation_input_tokens: 0,
    },
  });
}

function textOnlyResponse(text: string, model = "claude-sonnet-5-5") {
  return Response.json({
    id: "msg_text_only",
    type: "message",
    role: "assistant",
    model,
    stop_reason: "end_turn",
    stop_sequence: null,
    content: [{ type: "text", text }],
    usage: {
      input_tokens: 1200,
      output_tokens: 40,
      cache_read_input_tokens: 1000,
      cache_creation_input_tokens: 0,
    },
  });
}

describe("Anthropic client", () => {
  it("caches the static prompt, forces submit_turn, and parses the turn", async () => {
    const fetchImpl = vi.fn(async (..._args: Parameters<typeof fetch>) =>
      messageResponse({
        replies: ["¡Hola!", "¿Con qué presupuesto contás?"],
        collected: {
          interest: "2 dormitorios",
          budget: null,
          knowsProjects: null,
        },
        callTime: null,
        intent: "continue",
        needsHuman: false,
        forbiddenTopic: null,
        summary: ["Busca 2 dormitorios."],
      }),
    );
    const client = createAnthropicClient("sk-test", {
      fetch: fetchImpl as unknown as typeof fetch,
      maxRetries: 0,
    });
    const result = await client.complete(input);

    expect(result.output).toEqual({
      reply: "¡Hola!\n\n¿Con qué presupuesto contás?",
      replies: ["¡Hola!", "¿Con qué presupuesto contás?"],
      collected: {
        interest: "2 dormitorios",
        budget: null,
        knowsProjects: null,
      },
      callTime: null,
      intent: "continue",
      needsHuman: false,
      callNow: false,
      forbiddenTopic: null,
      summary: "- Busca 2 dormitorios.",
      sendFileIds: [],
    });
    expect(result.usage).toMatchObject({
      inputTokens: 1200,
      outputTokens: 80,
      cacheReadTokens: 1000,
      cacheWriteTokens: 0,
    });

    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe("https://api.anthropic.com/v1/messages");
    const body = JSON.parse(String(init?.body));
    expect(body.model).toBe("claude-haiku-4-5");
    expect(body.system).toEqual([
      {
        type: "text",
        text: "SYSTEM PROMPT",
        cache_control: { type: "ephemeral" },
      },
      { type: "text", text: "TURN CONTEXT" },
    ]);
    expect(body.tool_choice).toEqual({
      type: "tool",
      name: "submit_turn",
      disable_parallel_tool_use: true,
    });
    const schema = body.tools[0].input_schema;
    expect(schema.required).toEqual([
      "replies",
      "collected",
      "callTime",
      "intent",
      "needsHuman",
      "callNow",
      "forbiddenTopic",
      "summary",
    ]);
    expect(schema.properties.replies.type).toBe("array");
    expect(schema.properties.summary.type).toBe("array");
    expect(schema.properties.callNow.type).toBe("boolean");
    expect(schema.properties.collected.required).toEqual([
      "interest",
      "budget",
      "knowsProjects",
    ]);
    expect(schema.properties.collected.description).toContain(
      "confirmed, unambiguous values",
    );
    expect(schema.properties.collected.description).toContain(
      "never store provisional notes or placeholders",
    );
    expect(schema.properties.collected.properties.budget.description).toBe(
      "Presupuesto: Con qué presupuesto cuenta.",
    );
    expect(schema.properties.intent.enum).toEqual([
      "continue",
      "qualified",
      "not_interested",
      "disqualified",
    ]);
    expect(schema.properties.intent.description).toContain(
      "as soon as every required item is confirmed and the lead fits what the company offers",
    );
    expect(schema.properties.forbiddenTopic.enum).toEqual([
      "Rentabilidad futura",
      "Alquiler o renta garantizada, o cualquier promesa de ingresos.",
      null,
    ]);
    expect(body.scenario).toBeUndefined();
  });

  it("builds collected from the company's own items, and treats any forbidden-topic value as flagged", async () => {
    const config = parseCompanyConfig({
      ...baseConfig,
      collect: [
        {
          key: "zona",
          name: "Zona",
          description: "Barrio preferido.",
          required: false,
        },
      ],
      forbiddenTopics: { describe: [] },
    });
    const fetchImpl = vi.fn(async (..._args: Parameters<typeof fetch>) =>
      messageResponse({
        reply: "Te paso con un asesor.",
        collected: { zona: "Pocitos", ajena: "x" },
        callTime: null,
        intent: "continue",
        needsHuman: false,
        forbiddenTopic: true,
        summary: "- Quiere Pocitos.",
      }),
    );
    const client = createAnthropicClient("sk-test", {
      fetch: fetchImpl as unknown as typeof fetch,
      maxRetries: 0,
    });
    const result = await client.complete({
      ...input,
      scenario: { ...input.scenario, config },
    });
    expect(result.output.forbiddenTopic).toBe("(sin especificar)");
    expect(result.output.collected.zona).toBe("Pocitos");
    const body = JSON.parse(String(fetchImpl.mock.calls[0]![1]?.body));
    const schema = body.tools[0].input_schema;
    expect(Object.keys(schema.properties.collected.properties)).toEqual([
      "zona",
    ]);
    expect(schema.properties.intent.description).toContain(
      '"qualified" when the lead is ready for an advisor to contact them',
    );
    expect(schema.properties.intent.description).not.toContain(
      "every required item is confirmed",
    );
    expect(schema.properties.forbiddenTopic.enum).toBeUndefined();
  });

  it("asks again once when the tool input is invalid, then gives up", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(messageResponse({ reply: "x", intent: "maybe" }))
      .mockResolvedValueOnce(
        messageResponse({ reply: "Ok", intent: "continue" }),
      );
    const client = createAnthropicClient("sk-test", {
      fetch: fetchImpl as unknown as typeof fetch,
      maxRetries: 0,
    });
    await expect(client.complete(input)).resolves.toMatchObject({
      output: {
        reply: "Ok",
        collected: {},
        needsHuman: false,
        forbiddenTopic: null,
      },
    });

    const alwaysBad = vi.fn(async () => messageResponse({ nope: true }));
    const failing = createAnthropicClient("sk-test", {
      fetch: alwaysBad as unknown as typeof fetch,
      maxRetries: 0,
    });
    await expect(failing.complete(input)).rejects.toThrow(
      "invalid submit_turn input",
    );
    expect(alwaysBad).toHaveBeenCalledTimes(2);
  });

  it("surfaces API errors so the engine can fall back", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json(
        {
          type: "error",
          error: { type: "overloaded_error", message: "Overloaded" },
        },
        { status: 529 },
      ),
    );
    const client = createAnthropicClient("sk-test", {
      fetch: fetchImpl as unknown as typeof fetch,
      maxRetries: 0,
    });
    await expect(client.complete(input)).rejects.toThrow(/Overloaded/);
  });

  it("sends Anthropic vision image blocks and exposes sendFileIds when public files exist", async () => {
    const fetchImpl = vi.fn(async (..._args: Parameters<typeof fetch>) =>
      messageResponse({
        reply: "Te paso el brochure.",
        collected: { interest: null, budget: null, knowsProjects: null },
        callTime: null,
        intent: "continue",
        needsHuman: false,
        callNow: false,
        forbiddenTopic: null,
        summary: "- Pidió brochure.",
        sendFileIds: ["file-pub-1"],
      }),
    );
    const client = createAnthropicClient("sk-test", {
      fetch: fetchImpl as unknown as typeof fetch,
      maxRetries: 0,
    });
    const result = await client.complete({
      ...input,
      messages: [
        {
          role: "user",
          content: "Miralo",
          images: [{ mediaType: "image/jpeg", base64: "JVBERi0=" }],
        },
      ],
      scenario: {
        ...input.scenario,
        sendableFiles: [
          {
            id: "file-pub-1",
            path: "Brochure.pdf",
            format: "pdf",
            description: null,
          },
        ],
      },
    });
    expect(result.output.sendFileIds).toEqual(["file-pub-1"]);
    const body = JSON.parse(String(fetchImpl.mock.calls[0]![1]?.body));
    expect(body.messages[0]).toEqual({
      role: "user",
      content: [
        {
          type: "image",
          source: {
            type: "base64",
            media_type: "image/jpeg",
            data: "JVBERi0=",
          },
        },
        { type: "text", text: "Miralo" },
      ],
    });
    expect(
      body.tools[0].input_schema.properties.sendFileIds.items.enum,
    ).toEqual(["file-pub-1"]);
  });

  it("normalizes summary arrays and double-escaped \\n strings with stray quotes", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        messageResponse({
          replies: ["Ok."],
          collected: { interest: null, budget: null, knowsProjects: null },
          callTime: null,
          intent: "continue",
          needsHuman: false,
          callNow: false,
          forbiddenTopic: null,
          summary: ["- Busca 1 dormitorio", "Presupuesto USD 150.000"],
        }),
      )
      .mockResolvedValueOnce(
        messageResponse({
          replies: ["Ok."],
          collected: { interest: null, budget: null, knowsProjects: null },
          callTime: null,
          intent: "continue",
          needsHuman: false,
          callNow: false,
          forbiddenTopic: null,
          summary:
            '- Busca 1 dormitorio\\n- Presupuesto: 50.000 pesos\\n- Listo para que un asesor lo contacte"',
        }),
      );
    const client = createAnthropicClient("sk-test", {
      fetch: fetchImpl as unknown as typeof fetch,
      maxRetries: 0,
    });
    const fromArray = await client.complete(input);
    expect(fromArray.output.summary).toBe(
      "- Busca 1 dormitorio\n- Presupuesto USD 150.000",
    );
    const fromEscaped = await client.complete(input);
    expect(fromEscaped.output.summary).toBe(
      "- Busca 1 dormitorio\n- Presupuesto: 50.000 pesos\n- Listo para que un asesor lo contacte",
    );
  });

  it("omits temperature for models released after Claude 4.6 and sends it for older models", async () => {
    const fetchImpl = vi.fn(async (..._args: Parameters<typeof fetch>) =>
      messageResponse({
        replies: ["Hola."],
        collected: { interest: null, budget: null, knowsProjects: null },
        callTime: null,
        intent: "continue",
        needsHuman: false,
        callNow: false,
        forbiddenTopic: null,
        summary: ["Saludo inicial."],
      }),
    );
    const client = createAnthropicClient("sk-test", {
      fetch: fetchImpl as unknown as typeof fetch,
      maxRetries: 0,
    });

    for (const model of [
      "claude-haiku-5-5",
      "claude-haiku-5-5-20261101",
      "claude-sonnet-5-5",
      "claude-opus-4-7",
      "claude-opus-4-8",
      "claude-fable-5-1",
    ]) {
      await client.complete({ ...input, model, temperature: 0.4 });
      const body = JSON.parse(String(fetchImpl.mock.calls.at(-1)![1]?.body));
      expect(body).not.toHaveProperty("temperature");
    }

    for (const model of [
      "claude-haiku-4-5",
      "claude-haiku-4-5-20251001",
      "claude-sonnet-4-6",
      "claude-opus-4-6",
      "claude-3-5-haiku-20241022",
    ]) {
      await client.complete({ ...input, model, temperature: 0.4 });
      const body = JSON.parse(String(fetchImpl.mock.calls.at(-1)![1]?.body));
      expect(body.temperature).toBe(0.4);
    }
  });

  it("exposes supportsTemperature on fallback and listed Claude models", async () => {
    const byId = new Map(
      FALLBACK_CLAUDE_MODELS.map((m) => [m.value, m.supportsTemperature]),
    );
    expect(byId.get("claude-haiku-5-5")).toBe(false);
    expect(byId.get("claude-sonnet-5-5")).toBe(false);
    expect(byId.get("claude-opus-5-5")).toBe(false);
    expect(byId.get("claude-fable-5-1")).toBe(false);
    expect(byId.get("claude-opus-4-8")).toBe(false);
    expect(byId.get("claude-haiku-4-5")).toBe(true);
    expect(byId.get("claude-sonnet-4-6")).toBe(true);

    const fetchImpl = vi.fn(async () =>
      Response.json({
        data: [
          {
            id: "claude-haiku-5-5",
            display_name: "Claude Haiku 5.5",
            created_at: "2026-11-01T00:00:00Z",
            type: "model",
          },
          {
            id: "claude-haiku-4-5-20251001",
            display_name: "Claude Haiku 4.5",
            created_at: "2025-10-01T00:00:00Z",
            type: "model",
          },
        ],
        has_more: false,
        first_id: "claude-haiku-5-5",
        last_id: "claude-haiku-4-5-20251001",
      }),
    );
    const listed = await listClaudeModels(
      "sk-test",
      fetchImpl as unknown as typeof fetch,
    );
    expect(listed).toEqual([
      {
        value: "claude-haiku-5-5",
        label: "Claude Haiku 5.5",
        legacy: false,
        supportsTemperature: false,
      },
      {
        value: "claude-haiku-4-5-20251001",
        label: "Claude Haiku 4.5",
        legacy: true,
        supportsTemperature: true,
      },
    ]);
  });

  it("uses tool_choice auto for Claude 5.5+ (including Haiku 5.5 for adaptive thinking) and future models, and forced tool for Claude 3.x/4.x", async () => {
    const fetchImpl = vi.fn(async (..._args: Parameters<typeof fetch>) =>
      messageResponse({
        replies: ["Hola."],
        collected: { interest: null, budget: null, knowsProjects: null },
        callTime: null,
        intent: "continue",
        needsHuman: false,
        callNow: false,
        forbiddenTopic: null,
        summary: ["Saludo inicial."],
      }),
    );
    const client = createAnthropicClient("sk-test", {
      fetch: fetchImpl as unknown as typeof fetch,
      maxRetries: 0,
    });

    for (const model of [
      "claude-haiku-5-5",
      "claude-haiku-5-5-20261101",
      " CLAUDE-HAIKU-5-5 ",
      "claude-sonnet-5-5",
      "claude-sonnet-5-5-20261101",
      "claude-opus-5-5",
      "claude-fable-5-1",
      "claude-fable-5-2",
      "claude-sonnet-6-0",
      "claude-future-model",
    ]) {
      expect(modelSupportsForcedToolChoice(model)).toBe(false);
      await client.complete({ ...input, model });
      const body = JSON.parse(String(fetchImpl.mock.calls.at(-1)![1]?.body));
      expect(body.tool_choice).toEqual({
        type: "auto",
        disable_parallel_tool_use: true,
      });
    }

    for (const model of [
      "claude-sonnet-4-6",
      "claude-haiku-4-5-20251001",
      "claude-opus-4-8",
      "claude-opus-4-1",
      "claude-sonnet-4-0",
      "claude-sonnet-4",
      "claude-3-5-haiku-20241022",
    ]) {
      expect(modelSupportsForcedToolChoice(model)).toBe(true);
      await client.complete({ ...input, model });
      const body = JSON.parse(String(fetchImpl.mock.calls.at(-1)![1]?.body));
      expect(body.tool_choice).toEqual({
        type: "tool",
        name: "submit_turn",
        disable_parallel_tool_use: true,
      });
    }
  });

  it("retries once when a response under tool_choice auto omits submit_turn, then gives up", async () => {
    const sonnetInput: CompleteInput = {
      ...input,
      model: "claude-sonnet-5-5",
    };

    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(textOnlyResponse("¡Hola! ¿En qué te ayudo?"))
      .mockResolvedValueOnce(
        messageResponse({
          replies: ["¡Hola! ¿En qué te ayudo?"],
          collected: { interest: null, budget: null, knowsProjects: null },
          callTime: null,
          intent: "continue",
          needsHuman: false,
          callNow: false,
          forbiddenTopic: null,
          summary: ["Saludo inicial."],
        }),
      );
    const client = createAnthropicClient("sk-test", {
      fetch: fetchImpl as unknown as typeof fetch,
      maxRetries: 0,
    });

    await expect(client.complete(sonnetInput)).resolves.toMatchObject({
      output: {
        reply: "¡Hola! ¿En qué te ayudo?",
        replies: ["¡Hola! ¿En qué te ayudo?"],
        intent: "continue",
      },
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    for (const call of fetchImpl.mock.calls) {
      const body = JSON.parse(String(call[1]?.body));
      expect(body.tool_choice).toEqual({
        type: "auto",
        disable_parallel_tool_use: true,
      });
    }

    const alwaysTextOnly = vi.fn(async () =>
      textOnlyResponse("Sin llamada a herramienta"),
    );
    const failing = createAnthropicClient("sk-test", {
      fetch: alwaysTextOnly as unknown as typeof fetch,
      maxRetries: 0,
    });
    await expect(failing.complete(sonnetInput)).rejects.toThrow(
      "model returned no tool call (stop_reason: end_turn)",
    );
    expect(alwaysTextOnly).toHaveBeenCalledTimes(2);
  });

  it("uses max_tokens 4096 and sends output_config.effort only for supported models", async () => {
    const fetchImpl = vi.fn(async (..._args: Parameters<typeof fetch>) =>
      messageResponse({
        replies: ["Hola."],
        collected: { interest: null, budget: null, knowsProjects: null },
        callTime: null,
        intent: "continue",
        needsHuman: false,
        callNow: false,
        forbiddenTopic: null,
        summary: ["Saludo inicial."],
      }),
    );
    const client = createAnthropicClient("sk-test", {
      fetch: fetchImpl as unknown as typeof fetch,
      maxRetries: 0,
    });

    // Legacy models never receive output_config even with an explicit effort override.
    for (const model of [
      "claude-haiku-4-5",
      "claude-haiku-4-5-20251001",
      "claude-sonnet-4-5",
      "claude-3-5-haiku-20241022",
      "claude-unknown-future",
    ]) {
      expect(modelSupportsEffort(model)).toBe(false);
      expect(defaultEffortForModel(model)).toBeUndefined();
      await client.complete({ ...input, model, effort: "low" });
      const body = JSON.parse(String(fetchImpl.mock.calls.at(-1)![1]?.body));
      expect(body.max_tokens).toBe(4096);
      expect(body).not.toHaveProperty("output_config");
    }

    // High-default models (Sonnet 5.5, Sonnet 4.6) default to medium and accept overrides.
    expect(modelSupportsEffort("claude-sonnet-5-5")).toBe(true);
    expect(defaultEffortForModel("claude-sonnet-5-5")).toBe("medium");
    await client.complete({ ...input, model: "claude-sonnet-5-5" });
    expect(
      JSON.parse(String(fetchImpl.mock.calls.at(-1)![1]?.body)).output_config,
    ).toEqual({ effort: "medium" });

    await client.complete({
      ...input,
      model: "claude-sonnet-5-5",
      effort: "low",
    });
    expect(
      JSON.parse(String(fetchImpl.mock.calls.at(-1)![1]?.body)).output_config,
    ).toEqual({ effort: "low" });

    // Models whose API default is already medium (Haiku 5.5, Opus 5.5) omit output_config by default,
    // so Haiku 5.5 is never downgraded, while still allowing explicit eval overrides.
    expect(modelSupportsEffort("claude-haiku-5-5")).toBe(true);
    expect(defaultEffortForModel("claude-haiku-5-5")).toBeUndefined();
    await client.complete({ ...input, model: "claude-haiku-5-5" });
    expect(
      JSON.parse(String(fetchImpl.mock.calls.at(-1)![1]?.body)),
    ).not.toHaveProperty("output_config");

    await client.complete({
      ...input,
      model: "claude-haiku-5-5",
      effort: "medium",
      toolChoice: "auto",
    });
    const haikuOverrideBody = JSON.parse(
      String(fetchImpl.mock.calls.at(-1)![1]?.body),
    );
    expect(haikuOverrideBody.output_config).toEqual({ effort: "medium" });
    expect(haikuOverrideBody.tool_choice).toEqual({
      type: "auto",
      disable_parallel_tool_use: true,
    });
  });

  it("accumulates usage across retries and exposes thinkingTokens and stop metadata", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          id: "msg_retry_1",
          type: "message",
          role: "assistant",
          model: "claude-sonnet-5-5",
          stop_reason: "end_turn",
          stop_details: null,
          stop_sequence: null,
          content: [{ type: "text", text: "Sin herramienta" }],
          usage: {
            input_tokens: 500,
            output_tokens: 120,
            cache_read_input_tokens: 2000,
            cache_creation_input_tokens: 100,
            output_tokens_details: { thinking_tokens: 90 },
          },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          id: "msg_retry_2",
          type: "message",
          role: "assistant",
          model: "claude-sonnet-5-5",
          stop_reason: "tool_use",
          stop_details: null,
          stop_sequence: null,
          content: [
            {
              type: "tool_use",
              id: "toolu_2",
              name: "submit_turn",
              input: {
                replies: ["Hola."],
                collected: {
                  interest: null,
                  budget: null,
                  knowsProjects: null,
                },
                callTime: null,
                intent: "continue",
                needsHuman: false,
                callNow: false,
                forbiddenTopic: null,
                summary: ["Saludo."],
              },
            },
          ],
          usage: {
            input_tokens: 600,
            output_tokens: 200,
            cache_read_input_tokens: 2100,
            cache_creation_input_tokens: 0,
            output_tokens_details: { thinking_tokens: 110 },
          },
        }),
      );
    const client = createAnthropicClient("sk-test", {
      fetch: fetchImpl as unknown as typeof fetch,
      maxRetries: 0,
    });
    const res = await client.complete({ ...input, model: "claude-sonnet-5-5" });
    expect(res.usage).toMatchObject({
      model: "claude-sonnet-5-5",
      inputTokens: 1100,
      outputTokens: 320,
      cacheReadTokens: 4100,
      cacheWriteTokens: 100,
    });
    expect(res.meta).toEqual({
      stopReason: "tool_use",
      stopDetails: null,
      thinkingTokens: 200,
      attempts: 2,
    });
  });

  it("does not retry when stop_reason is max_tokens or refusal and attaches usage metadata to the error", async () => {
    const truncated = vi.fn(async () =>
      Response.json({
        id: "msg_max",
        type: "message",
        role: "assistant",
        model: "claude-sonnet-5-5",
        stop_reason: "max_tokens",
        stop_details: null,
        stop_sequence: null,
        content: [{ type: "text", text: "truncated" }],
        usage: {
          input_tokens: 400,
          output_tokens: 4096,
          cache_read_input_tokens: 1000,
          cache_creation_input_tokens: 0,
          output_tokens_details: { thinking_tokens: 3900 },
        },
      }),
    );
    const client = createAnthropicClient("sk-test", {
      fetch: truncated as unknown as typeof fetch,
      maxRetries: 0,
    });

    let caught: unknown;
    try {
      await client.complete({ ...input, model: "claude-sonnet-5-5" });
    } catch (error) {
      caught = error;
    }
    expect(truncated).toHaveBeenCalledTimes(1);
    expect(caught).toBeInstanceOf(InvalidModelOutputError);
    const err = caught as InvalidModelOutputError;
    expect(err.stopReason).toBe("max_tokens");
    expect(err.thinkingTokens).toBe(3900);
    expect(err.retryable).toBe(false);
    expect(err.usage).toMatchObject({
      model: "claude-sonnet-5-5",
      outputTokens: 4096,
    });

    const refused = vi.fn(async () =>
      Response.json({
        id: "msg_refusal",
        type: "message",
        role: "assistant",
        model: "claude-sonnet-5-5",
        stop_reason: "refusal",
        stop_details: {
          type: "refusal",
          category: "policy",
          explanation: "no",
        },
        stop_sequence: null,
        content: [],
        usage: {
          input_tokens: 300,
          output_tokens: 10,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
      }),
    );
    const refusalClient = createAnthropicClient("sk-test", {
      fetch: refused as unknown as typeof fetch,
      maxRetries: 0,
    });
    await expect(
      refusalClient.complete({ ...input, model: "claude-sonnet-5-5" }),
    ).rejects.toMatchObject({
      stopReason: "refusal",
      stopDetails: { type: "refusal", category: "policy", explanation: "no" },
      retryable: false,
    });
    expect(refused).toHaveBeenCalledTimes(1);
  });
});
