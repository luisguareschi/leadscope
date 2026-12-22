import pino from "pino";
import {
  parseCompanyConfig,
  type CompanyConfigInput,
} from "../../src/companies/company-config.js";
import {
  encryptSecrets,
  type CompanySecrets,
} from "../../src/companies/company-secrets.js";
import type { AppContext } from "../../src/context.js";
import type { AuthAdmin } from "../../src/integrations/auth/auth-admin.js";
import type { PushSender } from "../../src/integrations/push/push-sender.js";
import { createContext } from "../../src/create-context.js";
import {
  createIntegrations,
  type Integrations,
} from "../../src/integrations/registry.js";
import type { InboundMessage } from "../../src/integrations/whatsapp/messages.js";
import { parseEncryptionKey } from "../../src/lib/crypto.js";
import type { Logger } from "../../src/lib/logger.js";
import { createPrisma, type Db } from "../../src/lib/prisma.js";
import { scriptedLlm, type ScriptedLlm } from "./scripted-llm.js";
import {
  TEST_ENCRYPTION_KEY,
  TEST_KAPSO_WEBHOOK_SECRET,
  testEnv,
} from "./test-env.js";

let sharedDb: Db | null = null;

export function testDb(): Db {
  sharedDb ??= createPrisma(testEnv().DATABASE_URL);
  return sharedDb;
}

export async function resetDb(db: Db = testDb()): Promise<void> {
  await db.$executeRawUnsafe(
    'TRUNCATE "ClientInvoiceItem", "ClientInvoice", "PlatformBillingSettings", "ClientCharge", "CompanyBillingProfile", "PlatformCost", "PushSubscription", "CompanySettingsVersion", "AdminAuditEntry", "LlmUsage", "ThreadNote", "Message", "Thread", "KnowledgeFile", "KnowledgeFolder", "Operator", "Company" RESTART IDENTITY CASCADE',
  );
}

export const baseConfig: CompanyConfigInput = {
  assistantName: "Sofía",
  language: "es-UY",
  tone: "Breve y cordial, con voseo.",
  collect: [
    {
      key: "interest",
      name: "Interés",
      description: "Qué está buscando.",
      required: true,
    },
    {
      key: "budget",
      name: "Presupuesto",
      description: "Con qué presupuesto cuenta.",
      required: true,
    },
    {
      key: "knowsProjects",
      name: "Conoce los proyectos",
      description: "Si ya conoce los proyectos.",
      required: true,
    },
  ],
  forbiddenTopics: {
    describe: [
      "Rentabilidad futura",
      "Alquiler o renta garantizada, o cualquier promesa de ingresos.",
    ],
  },
  messages: {
    fallback: "Te va a contactar un asesor.",
    needsHuman: "Un asesor te va a responder eso.",
    nonText: "¿Me lo escribís?",
  },
  whatsapp: {
    welcomeTemplate: {
      name: "bienvenida",
      language: "es",
      bodyPreview: "¡Hola! Gracias por escribirnos.",
    },
  },
};

/** When test companies got their first settings versions: before any test clock. */
const CREATED_AT = new Date("2026-01-01T00:00:00Z");

export async function createCompany(
  db: Db,
  options: {
    slug?: string;
    /** `Company.name`; the slug when not given. */
    name?: string;
    phoneNumberId?: string;
    config?: Partial<CompanyConfigInput>;
    instructions?: string;
    secrets?: CompanySecrets;
    /** On by default, so the CRM tests write to the fake HubSpot. */
    hubspotEnabled?: boolean | null;
  } = {},
) {
  const slug = options.slug ?? "test-co";
  const name = options.name ?? slug;
  const config = parseCompanyConfig({ ...baseConfig, ...options.config });
  const instructions = options.instructions ?? "";
  const whatsappPhoneNumberId = options.phoneNumberId ?? `PNID-${slug}`;
  return db.company.create({
    data: {
      slug,
      name,
      config,
      instructions,
      whatsappPhoneNumberId,
      hubspotEnabled:
        options.hubspotEnabled === undefined ? true : options.hubspotEnabled,
      encryptedSecrets: encryptSecrets(
        options.secrets ?? {
          formLeadSecret: "form-secret",
          kapsoWebhookSecret: TEST_KAPSO_WEBHOOK_SECRET,
        },
        parseEncryptionKey(TEST_ENCRYPTION_KEY),
      ),
      settingsVersions: {
        create: [
          { kind: "config", config, createdAt: CREATED_AT },
          { kind: "instructions", instructions, createdAt: CREATED_AT },
          { kind: "companyName", companyName: name, createdAt: CREATED_AT },
          {
            kind: "whatsappPhoneNumberId",
            whatsappPhoneNumberId,
            createdAt: CREATED_AT,
          },
        ],
      },
    },
  });
}

export type TestContext = AppContext & { llm: ScriptedLlm };

export function createTestContext(
  options: {
    db?: Db;
    integrations?: Partial<Integrations>;
    authAdmin?: AuthAdmin;
    pushSender?: PushSender;
    logger?: Logger;
    now?: () => Date;
    sleep?: (ms: number) => Promise<void>;
    env?: Record<string, string>;
  } = {},
): TestContext {
  const env = testEnv(options.env);
  const logger = options.logger ?? pino({ level: "silent" });
  const llm = scriptedLlm();
  const base = createIntegrations(env, { llmFor: () => llm, logger });
  const ctx = createContext(env, {
    db: options.db ?? testDb(),
    integrations: { ...base, ...options.integrations },
    authAdmin: options.authAdmin,
    pushSender: options.pushSender,
    logger,
    now: options.now,
    sleep: options.sleep ?? (async () => undefined),
  });
  return Object.assign(ctx, { llm });
}

/** Waits for queued replies, then for the CRM writes and push notifications they asked for. */
export async function settle(ctx: AppContext): Promise<void> {
  await ctx.replies.drain();
  await Promise.all([ctx.crm.drain(), ctx.push.drain()]);
}

let messageCounter = 0;

export function inbound(
  phoneNumberId: string,
  overrides: Partial<InboundMessage> = {},
): InboundMessage {
  messageCounter += 1;
  return {
    phoneNumberId,
    waMessageId: `wamid.test.${Date.now()}.${messageCounter}`,
    from: "59899111222",
    profileName: "Ana",
    type: "text",
    body: "Hola",
    sentAt: new Date(),
    ...overrides,
  };
}
