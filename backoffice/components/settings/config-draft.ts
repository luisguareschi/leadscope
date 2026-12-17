import { DEFAULT_KAPSO_PLAN, sameKapsoPlan } from "@/lib/kapso-plans";
import type {
  CollectItem,
  CompanyConfig,
  KapsoPlan,
  StageConfig,
} from "@/lib/types";

/** What a config saved before the post-24h follow-up reads as. */
const DEFAULT_POST_WINDOW_FOLLOW_UP: CompanyConfig["postWindowFollowUp"] = {
  enabled: false,
  delayHours: 48,
  sendStartHour: 9,
  sendEndHour: 20,
  template: null,
};

const MEGABYTE = 1024 * 1024;

/** An item as the form edits it. `id` only keeps React rows stable while items move. */
export type CollectItemDraft = CollectItem & { id: string };
export type StageConfigDraft = StageConfig & { id: string };

/** The config as the form edits it: numbers and text lists are strings until they are saved. */
export type ConfigDraft = {
  assistantName: string;
  /** `Company.name`, saved with the config but versioned on its own. */
  companyName: string;
  language: string;
  timezone: string;
  defaultCountry: string;
  businessHours: string;
  tone: string;
  maxReplyChars: string;
  collect: CollectItemDraft[];
  stages: StageConfigDraft[];
  followUpEnabled: boolean;
  followUpDelayHours: string;
  followUpMaxCount: string;
  noResponseEnabled: boolean;
  noResponseHours: string;
  postWindowFollowUpEnabled: boolean;
  postWindowDelayHours: string;
  postWindowSendStartHour: string;
  postWindowSendEndHour: string;
  postWindowTemplateName: string;
  postWindowTemplateLanguage: string;
  postWindowTemplateBody: string;
  postWindowLeadNameFallback: string;
  forbiddenDescribe: string;
  needsHuman: string;
  fallback: string;
  nonText: string;
  unavailable: string;
  welcomeEnabled: boolean;
  templateName: string;
  templateLanguage: string;
  templateBody: string;
  kapsoPlan: KapsoPlan;
  transcriptProperty: string;
  model: string;
  temperature: string;
  historyLimit: string;
  timeoutSeconds: string;
  maxFileMegabytes: string;
  maxCharsPerFile: string;
  maxCharsTotal: string;
};

/** Where the API reports each form field's error. */
export const FIELD_PATHS: Record<keyof ConfigDraft, string> = {
  assistantName: "assistantName",
  companyName: "companyName",
  language: "language",
  timezone: "timezone",
  defaultCountry: "defaultCountry",
  businessHours: "businessHours",
  tone: "tone",
  maxReplyChars: "maxReplyChars",
  collect: "collect",
  stages: "stages",
  followUpEnabled: "followUp.enabled",
  followUpDelayHours: "followUp.delayHours",
  followUpMaxCount: "followUp.maxCount",
  noResponseEnabled: "inactivity.noResponseHours",
  noResponseHours: "inactivity.noResponseHours",
  postWindowFollowUpEnabled: "postWindowFollowUp.enabled",
  postWindowDelayHours: "postWindowFollowUp.delayHours",
  postWindowSendStartHour: "postWindowFollowUp.sendStartHour",
  postWindowSendEndHour: "postWindowFollowUp.sendEndHour",
  postWindowTemplateName: "postWindowFollowUp.template.name",
  postWindowTemplateLanguage: "postWindowFollowUp.template.language",
  postWindowTemplateBody: "postWindowFollowUp.template.bodyPreview",
  postWindowLeadNameFallback: "postWindowFollowUp.template.leadNameFallback",
  forbiddenDescribe: "forbiddenTopics.describe",
  needsHuman: "messages.needsHuman",
  fallback: "messages.fallback",
  nonText: "messages.nonText",
  unavailable: "messages.unavailable",
  welcomeEnabled: "whatsapp.welcomeTemplate",
  templateName: "whatsapp.welcomeTemplate.name",
  templateLanguage: "whatsapp.welcomeTemplate.language",
  templateBody: "whatsapp.welcomeTemplate.bodyPreview",
  kapsoPlan: "whatsapp.kapsoPlan",
  transcriptProperty: "crm.transcriptProperty",
  model: "llm.model",
  temperature: "llm.temperature",
  historyLimit: "llm.historyLimit",
  timeoutSeconds: "llm.timeoutMs",
  maxFileMegabytes: "knowledge.maxFileBytes",
  maxCharsPerFile: "knowledge.maxCharsPerFile",
  maxCharsTotal: "knowledge.maxCharsTotal",
};

/** The list itself (the cap) or, when only an item is wrong, a pointer to it. */
export function errorsByField(
  fields: Record<string, string>,
): Partial<Record<keyof ConfigDraft, string>> {
  const errors: Partial<Record<keyof ConfigDraft, string>> = {};
  for (const [key, path] of Object.entries(FIELD_PATHS)) {
    if (fields[path]) errors[key as keyof ConfigDraft] = fields[path];
  }
  // "Pick a template" is reported on the template itself; the picker shows it.
  const pickTemplate = fields["postWindowFollowUp.template"];
  if (pickTemplate && !errors.postWindowTemplateName)
    errors.postWindowTemplateName = pickTemplate;
  if (!errors.collect && Object.keys(itemErrors(fields)).length > 0)
    errors.collect = "Revisa los datos marcados.";
  if (!errors.stages && Object.keys(stageErrors(fields)).length > 0)
    errors.stages = "Revisa las etapas marcadas.";
  return errors;
}

/** Per-item messages keyed "<index>.<field>", from the API's "collect.<index>.<field>". */
export function itemErrors(
  fields: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([path]) => /^collect\.\d+\./.test(path))
      .map(([path, message]) => [path.slice("collect.".length), message]),
  );
}

/** Per-stage messages keyed "<index>.<field>", from the API's "stages.<index>.<field>". */
export function stageErrors(
  fields: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([path]) => /^stages\.\d+\./.test(path))
      .map(([path, message]) => [path.slice("stages.".length), message]),
  );
}

function withoutId(item: CollectItemDraft): CollectItem {
  return {
    key: item.key,
    name: item.name,
    description: item.description,
    required: item.required,
  };
}

function withoutStageId(stage: StageConfigDraft): StageConfig {
  return {
    key: stage.key,
    label: stage.label,
    color: stage.color,
    system: stage.system,
  };
}

let nextItemId = 0;
export function newItemId(): string {
  nextItemId += 1;
  return `item-${nextItemId}`;
}

/** Draft values compare by content; the item ids do not count as a change. */
export function sameDraftValue<K extends keyof ConfigDraft>(
  key: K,
  a: ConfigDraft[K],
  b: ConfigDraft[K],
): boolean {
  if (key === "collect") {
    const strip = (items: CollectItemDraft[]) =>
      JSON.stringify(items.map(withoutId));
    return strip(a as CollectItemDraft[]) === strip(b as CollectItemDraft[]);
  }
  if (key === "stages") {
    const strip = (stages: StageConfigDraft[]) =>
      JSON.stringify(stages.map(withoutStageId));
    return strip(a as StageConfigDraft[]) === strip(b as StageConfigDraft[]);
  }
  if (key === "kapsoPlan") {
    return sameKapsoPlan(a as KapsoPlan, b as KapsoPlan);
  }
  return a === b;
}

const lines = (values: string[]) => values.join("\n");
const fromLines = (value: string) =>
  value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
/** An empty or unreadable number is sent as NaN, so the API says which field to complete. */
const toNumber = (value: string) =>
  value.trim() === "" ? Number.NaN : Number(value.trim().replace(",", "."));
const round = (value: number) => Math.round(value * 100) / 100;

export function toDraft(
  config: CompanyConfig,
  companyName: string,
): ConfigDraft {
  const template = config.whatsapp.welcomeTemplate;
  const postWindow = config.postWindowFollowUp ?? DEFAULT_POST_WINDOW_FOLLOW_UP;
  return {
    assistantName: config.assistantName,
    companyName,
    language: config.language,
    timezone: config.timezone,
    defaultCountry: config.defaultCountry,
    businessHours: config.businessHours,
    tone: config.tone,
    maxReplyChars: String(config.maxReplyChars),
    collect: config.collect.map((item) => ({ ...item, id: newItemId() })),
    stages: config.stages.map((stage) => ({ ...stage, id: newItemId() })),
    followUpEnabled: config.followUp.enabled,
    followUpDelayHours: String(config.followUp.delayHours),
    followUpMaxCount: String(config.followUp.maxCount),
    noResponseEnabled: config.inactivity.noResponseHours !== null,
    noResponseHours: String(config.inactivity.noResponseHours ?? 24),
    postWindowFollowUpEnabled: postWindow.enabled,
    postWindowDelayHours: String(postWindow.delayHours),
    postWindowSendStartHour: String(postWindow.sendStartHour),
    postWindowSendEndHour: String(postWindow.sendEndHour),
    postWindowTemplateName: postWindow.template?.name ?? "",
    postWindowTemplateLanguage: postWindow.template?.language ?? "",
    postWindowTemplateBody: postWindow.template?.bodyPreview ?? "",
    postWindowLeadNameFallback: postWindow.template?.leadNameFallback ?? "",
    forbiddenDescribe: lines(config.forbiddenTopics.describe),
    needsHuman: config.messages.needsHuman,
    fallback: config.messages.fallback,
    nonText: config.messages.nonText,
    unavailable: config.messages.unavailable,
    welcomeEnabled: template !== null,
    templateName: template?.name ?? "",
    templateLanguage: template?.language ?? "es",
    templateBody: template?.bodyPreview ?? "",
    kapsoPlan: config.whatsapp.kapsoPlan ?? DEFAULT_KAPSO_PLAN,
    transcriptProperty: config.crm.transcriptProperty,
    model: config.llm.model,
    temperature: String(config.llm.temperature),
    historyLimit: String(config.llm.historyLimit),
    timeoutSeconds: String(round(config.llm.timeoutMs / 1000)),
    maxFileMegabytes: String(round(config.knowledge.maxFileBytes / MEGABYTE)),
    maxCharsPerFile: String(config.knowledge.maxCharsPerFile),
    maxCharsTotal: String(config.knowledge.maxCharsTotal),
  };
}

/** The config part of the draft. The company's name goes in the same request, apart from it. */
export function fromDraft(draft: ConfigDraft): CompanyConfig {
  return {
    assistantName: draft.assistantName,
    language: draft.language,
    tone: draft.tone,
    timezone: draft.timezone,
    defaultCountry: draft.defaultCountry,
    businessHours: draft.businessHours,
    collect: draft.collect.map(withoutId),
    stages: draft.stages.map(withoutStageId),
    followUp: {
      enabled: draft.followUpEnabled,
      delayHours: toNumber(draft.followUpDelayHours),
      maxCount: toNumber(draft.followUpMaxCount),
    },
    inactivity: {
      noResponseHours: draft.noResponseEnabled
        ? toNumber(draft.noResponseHours)
        : null,
    },
    postWindowFollowUp: {
      enabled: draft.postWindowFollowUpEnabled,
      delayHours: toNumber(draft.postWindowDelayHours),
      sendStartHour: toNumber(draft.postWindowSendStartHour),
      sendEndHour: toNumber(draft.postWindowSendEndHour),
      // Turning it off without a template still saves; the API asks for one only when it is on.
      template: draft.postWindowTemplateName.trim()
        ? {
            name: draft.postWindowTemplateName,
            language: draft.postWindowTemplateLanguage,
            bodyPreview: draft.postWindowTemplateBody,
            leadNameFallback: draft.postWindowLeadNameFallback,
          }
        : null,
    },
    forbiddenTopics: {
      describe: fromLines(draft.forbiddenDescribe),
    },
    messages: {
      fallback: draft.fallback,
      needsHuman: draft.needsHuman,
      nonText: draft.nonText,
      unavailable: draft.unavailable,
    },
    maxReplyChars: toNumber(draft.maxReplyChars),
    llm: {
      model: draft.model,
      temperature: toNumber(draft.temperature),
      historyLimit: toNumber(draft.historyLimit),
      timeoutMs: Math.round(toNumber(draft.timeoutSeconds) * 1000),
    },
    knowledge: {
      maxFileBytes: Math.round(toNumber(draft.maxFileMegabytes) * MEGABYTE),
      maxCharsPerFile: toNumber(draft.maxCharsPerFile),
      maxCharsTotal: toNumber(draft.maxCharsTotal),
    },
    crm: { provider: "hubspot", transcriptProperty: draft.transcriptProperty },
    whatsapp: {
      welcomeTemplate: draft.welcomeEnabled
        ? {
            name: draft.templateName,
            language: draft.templateLanguage,
            bodyPreview: draft.templateBody,
          }
        : null,
      kapsoPlan: draft.kapsoPlan,
    },
  };
}
