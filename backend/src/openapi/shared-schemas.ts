import { z } from "zod";
import { COMPANY_SECRET_NAMES } from "../companies/company-secrets.js";
import { editableConfigSchema } from "../companies/editable-config.js";
import { INTENTS } from "../engine/types.js";
import {
  KnowledgeVisibility,
  MessageDirection,
  SettingsKind,
  ThreadSource,
  ThreadState,
} from "../generated/prisma/enums.js";

export const isoDateTimeSchema = z.string().meta({ format: "date-time" });

export const binaryFileSchema = z
  .string()
  .meta({ format: "binary", description: "Archivo binario." });

export const okResponseSchema = z.object({ ok: z.literal(true) });

export const errorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    fields: z.record(z.string(), z.string()).optional(),
  }),
});

export const assistantStatusSchema = z.object({
  paused: z.boolean(),
  pausedAt: isoDateTimeSchema.nullable(),
  pausedByEmail: z.string().nullable(),
});

export const hubspotSettingsSchema = z.object({
  enabled: z.boolean(),
  portalId: z.string().nullable(),
  uiDomain: z.string().nullable(),
});

export const connectionCheckStatusSchema = z.enum([
  "ok",
  "warning",
  "error",
  "skipped",
]);

export const integrationCheckSchema = z.object({
  id: z.string(),
  status: connectionCheckStatusSchema,
  label: z.string(),
  detail: z.string(),
});

export const integrationCheckResultSchema = z.object({
  ready: z.boolean(),
  checks: z.array(integrationCheckSchema),
});

export const threadAssigneeSchema = z.object({
  id: z.string(),
  email: z.string(),
  archived: z.boolean(),
});

export const threadCrmSchema = z.object({
  status: z.enum(["none", "pending", "synced", "failed"]),
  contactId: z.string().nullable(),
  url: z.string().nullable(),
  syncedAt: isoDateTimeSchema.nullable(),
  lastError: z.string().nullable(),
  retriesExhausted: z.boolean(),
});

export const threadStateSchema = z.enum([
  ThreadState.greeting,
  ThreadState.qualify,
  ThreadState.answer,
  ThreadState.handoff,
  ThreadState.closed,
]);

export const threadDtoSchema = z.object({
  id: z.string(),
  phone: z.string().nullable(),
  bsuid: z.string().nullable(),
  username: z.string().nullable(),
  name: z.string().nullable(),
  email: z.string().nullable(),
  source: z.enum([ThreadSource.whatsapp, ThreadSource.form]),
  state: threadStateSchema,
  stage: z.string(),
  botActivity: z.enum(["active", "paused", "needs_human"]),
  paused: z.boolean(),
  pausedAt: isoDateTimeSchema.nullable(),
  needsHuman: z.boolean(),
  needsHumanReason: z.string().nullable(),
  handedOffAt: isoDateTimeSchema.nullable(),
  wroteAgain: z.boolean(),
  assignee: threadAssigneeSchema.nullable(),
  assignedAt: isoDateTimeSchema.nullable(),
  contactedAt: isoDateTimeSchema.nullable(),
  contactedBy: z.string().nullable(),
  stageChange: z
    .object({
      at: isoDateTimeSchema,
      by: z.string().nullable(),
    })
    .nullable(),
  collected: z.record(z.string(), z.string()),
  summary: z.string().nullable(),
  callTime: z.string().nullable(),
  lastInboundAt: isoDateTimeSchema.nullable(),
  lastMessageAt: isoDateTimeSchema.nullable(),
  lastMessagePreview: z.string().nullable(),
  replyWindowClosesAt: isoDateTimeSchema.nullable(),
  crm: threadCrmSchema.nullable(),
  createdAt: isoDateTimeSchema,
});

export const collectedRowSchema = z.object({
  key: z.string(),
  name: z.string(),
  required: z.boolean().nullable(),
  value: z.string().nullable(),
});

export const messageDtoSchema = z.object({
  id: z.string(),
  direction: z.enum([MessageDirection.inbound, MessageDirection.outbound]),
  type: z.string(),
  body: z.string(),
  status: z.string().nullable(),
  error: z.string().nullable(),
  sentAt: isoDateTimeSchema,
  imported: z.boolean(),
  media: z
    .object({
      mimeType: z.string(),
      fileName: z.string().nullable(),
    })
    .nullable(),
  sentBy: z
    .union([
      z.object({
        kind: z.literal("panel"),
        email: z.string(),
        support: z.boolean(),
      }),
      z.object({
        kind: z.literal("whatsapp_app"),
      }),
    ])
    .nullable(),
});

export const threadNoteDtoSchema = z.object({
  id: z.string(),
  body: z.string(),
  author: z.object({
    email: z.string(),
    support: z.boolean(),
  }),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export const knowledgeVisibilitySchema = z.enum([
  KnowledgeVisibility.internal,
  KnowledgeVisibility.public,
]);

export const knowledgeFileDtoSchema = z.object({
  id: z.string(),
  folderId: z.string().nullable(),
  name: z.string(),
  format: z.string(),
  formatLabel: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  charCount: z.number().int(),
  visibility: knowledgeVisibilitySchema,
  includeInPrompt: z.boolean(),
  hasFile: z.boolean(),
  description: z.string().nullable(),
  uploadedBy: z.string().nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export const knowledgeFolderDtoSchema = z.object({
  id: z.string(),
  parentId: z.string().nullable(),
  name: z.string(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export const secretNameSchema = z.enum(
  COMPANY_SECRET_NAMES as [
    (typeof COMPANY_SECRET_NAMES)[number],
    ...(typeof COMPANY_SECRET_NAMES)[number][],
  ],
);

export const secretStatusSchema = z.object({
  name: secretNameSchema,
  set: z.boolean(),
  last4: z.string().nullable(),
});

export const settingsKindSchema = z.enum([
  SettingsKind.config,
  SettingsKind.instructions,
  SettingsKind.whatsappPhoneNumberId,
  SettingsKind.companyName,
]);

export const settingsDtoSchema = z.object({
  config: editableConfigSchema,
  companyName: z.string(),
  instructions: z.string(),
  whatsappPhoneNumberId: z.string().nullable(),
  kapsoWebhookPath: z.string(),
  formLeadPath: z.string(),
  hubspot: hubspotSettingsSchema,
  assistant: assistantStatusSchema,
  platformRules: z.string(),
  currentVersions: z.object({
    config: z.string().nullable(),
    instructions: z.string().nullable(),
    companyName: z.string().nullable(),
    whatsappPhoneNumberId: z.string().nullable(),
  }),
  limits: z.object({
    instructionsMaxChars: z.number().int(),
  }),
});

export const settingsVersionDtoSchema = z.object({
  id: z.string(),
  kind: settingsKindSchema,
  createdAt: isoDateTimeSchema,
  createdByEmail: z.string().nullable(),
  viaSupport: z.boolean(),
  restoredFromId: z.string().nullable(),
  current: z.boolean(),
  config: z.record(z.string(), z.unknown()).nullable(),
  instructions: z.string().nullable(),
  companyName: z.string().nullable(),
  whatsappPhoneNumberId: z.string().nullable(),
});

export const companyDtoSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  createdAt: isoDateTimeSchema,
  archivedAt: isoDateTimeSchema.nullable(),
  assistantPaused: z.boolean(),
  assistantPausedAt: isoDateTimeSchema.nullable(),
  assistantPausedByEmail: z.string().nullable(),
  operators: z.array(
    z.object({
      id: z.string(),
      email: z.string(),
      archived: z.boolean(),
    }),
  ),
});

export const operatorDtoSchema = z.object({
  id: z.string(),
  email: z.string(),
  createdAt: isoDateTimeSchema,
  archivedAt: isoDateTimeSchema.nullable(),
  hasLogin: z.boolean(),
  confirmed: z.boolean(),
  lastSignInAt: isoDateTimeSchema.nullable(),
  invitedAt: isoDateTimeSchema.nullable(),
  inviteError: z.string().nullable(),
  platformAdmin: z.boolean(),
});

export const inviteOutcomeSchema = z.union([
  z.object({ status: z.enum(["sent", "linked", "reset_sent"]) }),
  z.object({ status: z.literal("failed"), message: z.string() }),
]);

export const intentSchema = z.enum(INTENTS);
