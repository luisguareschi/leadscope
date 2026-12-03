import type { CompanyConfig } from "../companies/company-config.js";
import type { ChatTurn } from "../engine/history.js";
import type {
  KnowledgeDocument,
  PromptThread,
  SendableFile,
} from "../engine/prompt.js";
import type { ModelTurn } from "../engine/types.js";

export type EffortLevel = "low" | "medium" | "high" | "xhigh" | "max";

export type CompleteInput = {
  model: string;
  temperature: number;
  timeoutMs: number;
  /** Optional reasoning effort override for models that support `output_config.effort`. */
  effort?: EffortLevel;
  /** Optional tool_choice override (used by eval scripts; production uses model capabilities). */
  toolChoice?: "auto" | "tool";
  /** Static system prompt, cached between turns. */
  system: string;
  /** Per-turn context appended after the cached block. */
  turnContext: string;
  messages: ChatTurn[];
  /**
   * Structured view of the same turn. The real client builds submit_turn from its config and
   * sendable public files and sends nothing else from it; the local fake reads all of it.
   */
  scenario: {
    thread: PromptThread;
    config: CompanyConfig;
    /** `Company.name`. The assistant's own name is `config.assistantName`. */
    companyName: string;
    documents: KnowledgeDocument[];
    sendableFiles?: SendableFile[];
    followUp?: boolean;
  };
};

export type LlmUsageRecord = {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  latencyMs: number;
};

export type LlmResponseMeta = {
  stopReason: string | null;
  stopDetails: unknown;
  thinkingTokens: number;
  attempts: number;
};

export type CompleteResult = {
  output: ModelTurn;
  usage: LlmUsageRecord;
  meta?: LlmResponseMeta;
};

export type LlmClient = {
  readonly kind: "anthropic" | "fake";
  complete(input: CompleteInput): Promise<CompleteResult>;
};
