import "dotenv/config";
import { z } from "zod";

const emptyToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;
const optionalString = z.preprocess(emptyToUndefined, z.string().optional());
const optionalTrimmedString = z.preprocess(
  (value) => (typeof value === "string" ? value.trim() || undefined : value),
  z.string().optional(),
);
const booleanFlag = z.preprocess(
  (value) =>
    typeof value === "string" ? value.toLowerCase() === "true" : value,
  z.boolean(),
);

const envSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    PORT: z.coerce.number().int().positive().default(3001),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    DATABASE_URL: z.string().min(1),
    SECRETS_ENCRYPTION_KEY: z.string().min(1),
    AUTH_MODE: z.enum(["dev", "supabase"]).default("supabase"),
    SUPABASE_URL: optionalString,
    SUPABASE_JWT_SECRET: optionalString,
    SUPABASE_SERVICE_ROLE_KEY: optionalString,
    SUPABASE_STORAGE_BUCKET: z.string().min(1).default("leadscope-files"),
    BACKOFFICE_ORIGIN: z.string().default("http://localhost:3000"),
    /**
     * Comma-separated emails that may create companies. Checked against the signed-in
     * Supabase email. Empty means no one. Do not hardcode a person here.
     */
    PLATFORM_ADMIN_EMAILS: z.string().default(""),
    ALLOW_FAKE_INTEGRATIONS: booleanFlag.default(false),
    ANTHROPIC_API_KEY: optionalString,
    REPLY_DEBOUNCE_MS: z.coerce.number().int().min(0).default(5000),
    SENTRY_DSN: optionalString,
    SENTRY_TRACES_SAMPLE_RATE: z.preprocess(
      emptyToUndefined,
      z.coerce.number().min(0).max(1).default(1),
    ),
    VAPID_PUBLIC_KEY: optionalTrimmedString,
    VAPID_PRIVATE_KEY: optionalTrimmedString,
    VAPID_SUBJECT: optionalTrimmedString,
  })
  .superRefine((env, ctx) => {
    if (Boolean(env.VAPID_PUBLIC_KEY) !== Boolean(env.VAPID_PRIVATE_KEY)) {
      ctx.addIssue({
        code: "custom",
        path: [env.VAPID_PUBLIC_KEY ? "VAPID_PRIVATE_KEY" : "VAPID_PUBLIC_KEY"],
        message: "VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be set together",
      });
    }
    if (
      env.VAPID_SUBJECT &&
      !env.VAPID_SUBJECT.startsWith("mailto:") &&
      !env.VAPID_SUBJECT.startsWith("https://")
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["VAPID_SUBJECT"],
        message: "VAPID_SUBJECT must start with mailto: or https://",
      });
    }
    if (env.NODE_ENV !== "production") return;
    if (env.AUTH_MODE === "dev") {
      ctx.addIssue({
        code: "custom",
        path: ["AUTH_MODE"],
        message: "dev auth is not allowed in production",
      });
    }
    if (env.ALLOW_FAKE_INTEGRATIONS) {
      ctx.addIssue({
        code: "custom",
        path: ["ALLOW_FAKE_INTEGRATIONS"],
        message: "fake integrations are not allowed in production",
      });
    }
    if (env.AUTH_MODE === "supabase" && !env.SUPABASE_URL) {
      ctx.addIssue({
        code: "custom",
        path: ["SUPABASE_URL"],
        message: "required for supabase auth",
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const problems = parsed.error.issues.map(
      (issue) => `  ${issue.path.join(".")}: ${issue.message}`,
    );
    throw new Error(`Invalid environment:\n${problems.join("\n")}`);
  }
  return parsed.data;
}
