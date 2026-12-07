import type { LeadStage, SystemLeadStage } from "./stages.js";

export const INTENTS = [
  "continue",
  "qualified",
  "not_interested",
  "disqualified",
] as const;
export type Intent = (typeof INTENTS)[number];

export type ThreadState =
  "greeting" | "qualify" | "answer" | "handoff" | "closed";

export type { LeadStage, SystemLeadStage };

/** What the lead told us, by collect item key (`config.collect[].key`). Only non-empty values. */
export type Collected = Record<string, string>;

export type LeadFields = {
  collected: Collected;
  callTime: string | null;
};

/** What the engine needs to know about a collect item. */
export type CollectRule = { key: string; required: boolean };

export type ThreadSnapshot = {
  state: ThreadState;
  /** Qualifying when absent. */
  stage?: LeadStage;
  /** Who set the current stage: an email when a person picked it in the panel, null for the bot. */
  stageChangedByEmail?: string | null;
  /** `Thread.collected` as stored (JSON). Read with `collectedOf`. */
  collected: unknown;
  callTime: string | null;
  summary?: string | null;
};

/** What the model returns through the submit_turn tool. */
export type ModelTurn = {
  /** Joined reply text (all bubbles joined by `\n\n`). */
  reply: string;
  /** Separate short WhatsApp bubbles to send in order (1..MAX_REPLY_BUBBLES). */
  replies?: string[];
  /** By collect item key; null when this turn does not add or change it. */
  collected: Record<string, string | null>;
  callTime: string | null;
  intent: Intent;
  /** The lead needs a person (complaint, existing purchase, something only a person can answer). */
  needsHuman: boolean;
  /** The lead wants to talk to a person now ("llámenme", "quiero hablar con alguien"). */
  callNow: boolean;
  /** The forbidden topic the lead asked about (or the reply would touch), as listed in config. */
  forbiddenTopic: string | null;
  /** Short bullets: the conversation so far and what the lead wants. */
  summary: string | null;
  /** Optional IDs of public KnowledgeFiles the model wants to send to the lead on this turn. */
  sendFileIds?: string[];
};

export type TurnInput =
  | { kind: "model"; output: ModelTurn }
  | { kind: "model_failure"; reason: string }
  | { kind: "non_text" }
  | { kind: "unavailable" };

export type CrmActionKind = "handoff" | "close" | "needs_human" | "update";

export type TurnRules = {
  maxReplyChars: number;
  collect: CollectRule[];
  messages: {
    fallback: string;
    needsHuman: string;
    nonText: string;
    unavailable: string;
  };
};

export type TurnDecision = {
  state: ThreadState;
  stage: LeadStage;
  fields: LeadFields;
  summary: string | null;
  /** Joined reply text (`replies.join("\n\n")`). */
  reply: string;
  /** Non-empty list of WhatsApp text bubbles to send in order. */
  replies: string[];
  /** Validated IDs of public files to send after the reply (empty when none or on stop paths). */
  sendFileIds: string[];
  /** Set when the bot stops itself and waits for an operator. */
  needsHuman: { reason: string } | null;
  crm: CrmActionKind | null;
};
