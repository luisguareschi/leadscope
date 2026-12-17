import { z } from "zod";
import {
  DEFAULT_STAGES,
  normalizeStages,
  STAGE_COLORS,
  type StageConfig,
} from "../engine/stages.js";
import {
  DEFAULT_KAPSO_PLAN,
  KAPSO_PLAN_PRESETS,
  KAPSO_PLAN_TIERS,
  kapsoPlanSchema,
  resolveKapsoPlan,
  type KapsoPlan,
  type KapsoPlanTier,
  type ResolvedKapsoPlan,
} from "./kapso-plan.js";

export {
  DEFAULT_KAPSO_PLAN,
  KAPSO_PLAN_PRESETS,
  KAPSO_PLAN_TIERS,
  kapsoPlanSchema,
  resolveKapsoPlan,
  type KapsoPlan,
  type KapsoPlanTier,
  type ResolvedKapsoPlan,
};

/** Default `messages.unavailable`: what the lead gets when WhatsApp loses their message (Meta 131060). */
export const DEFAULT_UNAVAILABLE_MESSAGE =
  "No pude recibir bien tu mensaje anterior. ¿Me lo puedes volver a enviar?";

/** Hard ceiling for any upload. A company's own `knowledge.maxFileBytes` cannot go above it. */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export const DEFAULT_FOLLOW_UP = {
  enabled: false,
  delayHours: 4,
  maxCount: 1,
};

/** An approved WhatsApp template sent automatically once the 24-hour window has closed. */
export type PostWindowFollowUpTemplate = {
  name: string;
  language: string;
  /** The approved text, so the panel shows what the lead will receive. */
  bodyPreview: string;
  /** Fills a 1-variable template when the lead has no name; empty for 0-variable templates. */
  leadNameFallback: string;
};

export const DEFAULT_POST_WINDOW_FOLLOW_UP = {
  enabled: false,
  delayHours: 48,
  /** Local hours in `timezone`, half-open: sends from `sendStartHour:00` until before `sendEndHour:00`. */
  sendStartHour: 9,
  sendEndHour: 20,
  template: null as PostWindowFollowUpTemplate | null,
};

export const DEFAULT_INACTIVITY = {
  noResponseHours: 24 as number | null,
};

const stageConfigSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  color: z.enum(STAGE_COLORS).default("muted"),
  system: z.boolean().default(false),
});

export type { StageConfig };

export const DEFAULT_KNOWLEDGE_LIMITS = {
  /** Raw upload size. PDFs with images are large even when their text is small. */
  maxFileBytes: 15 * 1024 * 1024,
  /** Extracted text per file, about 15k tokens. */
  maxCharsPerFile: 60_000,
  /** Extracted text across all files, about 40k tokens of prompt. */
  maxCharsTotal: 150_000,
};

/** How many items a company can ask the assistant to find out. */
export const MAX_COLLECT_ITEMS = 10;

const collectItemSchema = z.object({
  /** Stable id: the key in `Thread.collected` and in submit_turn's `collected`. */
  key: z.string().min(1),
  /** Short label for the panel and the CRM summary, e.g. "Presupuesto". */
  name: z.string().min(1),
  /** What to find out, for the prompt. Not a question to read out. */
  description: z.string().default(""),
  /** Handoff waits for every required item. */
  required: z.boolean().default(true),
});

export type CollectItem = z.infer<typeof collectItemSchema>;

/** The three items every company had before the list was configurable, keyed as the old columns. */
const LEGACY_COLLECT = [
  { key: "interest", name: "Interés" },
  { key: "budget", name: "Presupuesto" },
  { key: "knowsProjects", name: "Conoce los proyectos" },
] as const;

/**
 * Configs saved before Oct 2026 had three fixed `questions` and regex `forbiddenTopics.patterns`.
 * Turns that shape into today's: the three questions become three required items with the same
 * keys (their wording becomes the description), and the patterns are dropped. A current config
 * comes back unchanged. The SQL migration does the same to stored rows.
 *
 * Configs saved before the names were split had one `displayName`, labeled as the assistant's name
 * but used in the prompt as the company's. It becomes `assistantName`, empty when it only repeated
 * the company's name (`Company.name` is the company's name now). Without `companyName` it is kept
 * as the assistant's name. Same mapping as the 20261022090000 migration.
 */
export function upgradeLegacyConfig(
  value: unknown,
  companyName?: string,
): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const config = { ...(value as Record<string, unknown>) };
  if ("displayName" in config) {
    if (!("assistantName" in config)) {
      const name =
        typeof config.displayName === "string" ? config.displayName.trim() : "";
      const repeatsCompany =
        companyName !== undefined &&
        name.toLowerCase() === companyName.trim().toLowerCase();
      config.assistantName = repeatsCompany ? "" : name;
    }
    delete config.displayName;
  }
  if (!("collect" in config) && config.questions) {
    const questions = config.questions as Record<string, unknown>;
    config.collect = LEGACY_COLLECT.map((item) => ({
      ...item,
      description:
        typeof questions[item.key] === "string" ? questions[item.key] : "",
      required: true,
    }));
  }
  delete config.questions;
  const forbidden = config.forbiddenTopics;
  if (forbidden && typeof forbidden === "object" && "patterns" in forbidden) {
    const { patterns: _patterns, ...rest } = forbidden as Record<
      string,
      unknown
    >;
    config.forbiddenTopics = rest;
  }
  return config;
}

const configShape = z.object({
  /**
   * The assistant's own name, e.g. "Almira". Empty: it introduces itself only as the company's
   * virtual assistant. The company's name is `Company.name`, never this.
   */
  assistantName: z.string().default(""),
  /** BCP 47 language of the conversation, e.g. "es-UY". */
  language: z.string().min(1),
  /** How the assistant writes, in the company's own words. */
  tone: z.string().min(1),
  timezone: z.string().default("America/Montevideo"),
  /** ISO country used to read phone numbers typed without a country code. */
  defaultCountry: z.string().length(2).default("UY"),
  businessHours: z.string().default(""),
  /** What the assistant finds out from the lead, in its own words and order. */
  collect: z.array(collectItemSchema).min(1),
  forbiddenTopics: z
    .object({
      /**
       * Plain-language list given to the model. When the model flags one (submit_turn's
       * `forbiddenTopic`), the engine sends `messages.needsHuman` instead of the model's reply.
       */
      describe: z.array(z.string().min(1)).default([]),
    })
    .default({ describe: [] }),
  messages: z.object({
    /** Sent when the model fails or a reply is blocked. The bot then waits for a human. */
    fallback: z.string().min(1),
    /** Sent when the lead asks for something only a person can handle. The bot then waits for a human. */
    needsHuman: z.string().min(1),
    /** Sent when the lead only sends audio, images, or stickers. */
    nonText: z.string().min(1),
    /**
     * Sent when WhatsApp delivers "message unavailable" (Meta error 131060) instead of
     * what the lead wrote. Configs from before this field get the default.
     */
    unavailable: z.string().min(1).default(DEFAULT_UNAVAILABLE_MESSAGE),
  }),
  maxReplyChars: z.number().int().min(80).max(4096).default(600),
  llm: z
    .object({
      model: z.string().default("claude-haiku-5-5"),
      temperature: z.number().min(0).max(1).default(0.4),
      historyLimit: z.number().int().min(4).max(200).default(40),
      timeoutMs: z.number().int().min(1000).default(25_000),
    })
    .default({
      model: "claude-haiku-5-5",
      temperature: 0.4,
      historyLimit: 40,
      timeoutMs: 25_000,
    }),
  knowledge: z
    .object({
      maxFileBytes: z
        .number()
        .int()
        .positive()
        .default(DEFAULT_KNOWLEDGE_LIMITS.maxFileBytes),
      maxCharsPerFile: z
        .number()
        .int()
        .positive()
        .default(DEFAULT_KNOWLEDGE_LIMITS.maxCharsPerFile),
      maxCharsTotal: z
        .number()
        .int()
        .positive()
        .default(DEFAULT_KNOWLEDGE_LIMITS.maxCharsTotal),
    })
    .default(DEFAULT_KNOWLEDGE_LIMITS),
  crm: z
    .object({
      provider: z.literal("hubspot").default("hubspot"),
      /** Internal name of the HubSpot long-text property that receives the summary. Empty until it exists. */
      transcriptProperty: z.string().default(""),
    })
    .default({ provider: "hubspot", transcriptProperty: "" }),
  whatsapp: z
    .object({
      /** Approved template sent to leads who arrive from a form. Null until Meta approves one. */
      welcomeTemplate: z
        .object({
          name: z.string().min(1),
          language: z.string().min(1),
          /** The approved text, so the transcript and the model see what the lead received. */
          bodyPreview: z.string().default(""),
        })
        .nullable()
        .default(null),
      /** Kapso subscription plan for this company's WhatsApp project. */
      kapsoPlan: kapsoPlanSchema.default(DEFAULT_KAPSO_PLAN),
    })
    .default({ welcomeTemplate: null, kapsoPlan: DEFAULT_KAPSO_PLAN }),
  /** Pipeline stages for this company: all 6 system stages plus optional custom stages. */
  stages: z
    .array(stageConfigSchema)
    .default(() => DEFAULT_STAGES.map((stage) => ({ ...stage })))
    .transform((stages) => normalizeStages(stages)),
  /** Automatic bot-generated follow-up within WhatsApp's 24-hour window while qualifying. */
  followUp: z
    .object({
      enabled: z.boolean().default(DEFAULT_FOLLOW_UP.enabled),
      delayHours: z
        .number()
        .int()
        .min(1)
        .max(20)
        .default(DEFAULT_FOLLOW_UP.delayHours),
      maxCount: z
        .number()
        .int()
        .min(1)
        .max(2)
        .default(DEFAULT_FOLLOW_UP.maxCount),
    })
    .default(DEFAULT_FOLLOW_UP),
  /**
   * One automatic approved-template follow-up once WhatsApp's 24-hour window has closed, for a lead
   * in Calificando or the assistant's own Sin respuesta. Meta bills every template sent.
   */
  postWindowFollowUp: z
    .object({
      enabled: z.boolean().default(DEFAULT_POST_WINDOW_FOLLOW_UP.enabled),
      delayHours: z
        .number()
        .int()
        .min(25)
        .max(168)
        .default(DEFAULT_POST_WINDOW_FOLLOW_UP.delayHours),
      sendStartHour: z
        .number()
        .int()
        .min(0)
        .max(23)
        .default(DEFAULT_POST_WINDOW_FOLLOW_UP.sendStartHour),
      sendEndHour: z
        .number()
        .int()
        .min(1)
        .max(24)
        .default(DEFAULT_POST_WINDOW_FOLLOW_UP.sendEndHour),
      template: z
        .object({
          name: z.string().min(1),
          language: z.string().min(1),
          bodyPreview: z.string().default(""),
          leadNameFallback: z.string().default(""),
        })
        .nullable()
        .default(null),
    })
    .default(DEFAULT_POST_WINDOW_FOLLOW_UP),
  /** Auto-transition silent qualifying threads to `no_response` after N hours (null disables). */
  inactivity: z
    .object({
      noResponseHours: z
        .number()
        .int()
        .min(1)
        .max(720)
        .nullable()
        .default(DEFAULT_INACTIVITY.noResponseHours),
    })
    .default(DEFAULT_INACTIVITY),
});

export const companyConfigSchema = z.preprocess(
  (value) => upgradeLegacyConfig(value),
  configShape,
);

export type CompanyConfig = z.infer<typeof configShape>;
export type CompanyConfigInput = z.input<typeof configShape>;

/** `companyName` lets a config from before the name split drop a display name that was the company's. */
export function parseCompanyConfig(
  value: unknown,
  companyName?: string,
): CompanyConfig {
  return companyConfigSchema.parse(upgradeLegacyConfig(value, companyName));
}
