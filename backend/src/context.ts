import type { Env } from "./config/env.js";
import type { CrmQueue } from "./conversation/crm-queue.js";
import type { PushQueue } from "./conversation/push-queue.js";
import type { ReplyScheduler } from "./conversation/reply-scheduler.js";
import type { AuthAdmin } from "./integrations/auth/auth-admin.js";
import type { PushSender } from "./integrations/push/push-sender.js";
import type { Integrations } from "./integrations/registry.js";
import type { FileStorage } from "./integrations/storage/storage.js";
import type { Logger } from "./lib/logger.js";
import type { Db } from "./lib/prisma.js";

/** Everything a controller, service, or job needs. Built once at startup (or per test). */
export type AppContext = {
  env: Env;
  db: Db;
  encryptionKey: Buffer;
  integrations: Integrations;
  /** Binary storage for knowledge attachments and WhatsApp media (Supabase Storage or dev fake). */
  storage: FileStorage;
  /** Panel logins: Supabase's admin API, or an in-memory fake with `AUTH_MODE=dev`. */
  authAdmin: AuthAdmin;
  /** Web Push VAPID transport, or disabled when VAPID env vars are not set. */
  pushSender: PushSender;
  logger: Logger;
  replies: ReplyScheduler;
  /** Background CRM writes; see `crmRequest` for how one is asked for. */
  crm: CrmQueue;
  /** Background Web Push notification dispatch. */
  push: PushQueue;
  now: () => Date;
  /** Delay between sequential WhatsApp bubbles (no-op in tests). */
  sleep: (ms: number) => Promise<void>;
};
