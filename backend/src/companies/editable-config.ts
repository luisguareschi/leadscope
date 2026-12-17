import { isSupportedCountry } from "libphonenumber-js";
import { z } from "zod";
import {
  DEFAULT_STAGES,
  isSystemStage,
  MAX_CUSTOM_STAGES,
  STAGE_COLORS,
  SYSTEM_STAGE_KEYS,
} from "../engine/stages.js";
import { HttpError } from "../lib/http-error.js";
import {
  DEFAULT_FOLLOW_UP,
  DEFAULT_INACTIVITY,
  DEFAULT_KAPSO_PLAN,
  DEFAULT_POST_WINDOW_FOLLOW_UP,
  DEFAULT_UNAVAILABLE_MESSAGE,
  MAX_COLLECT_ITEMS,
  MAX_UPLOAD_BYTES,
  type CompanyConfig,
} from "./company-config.js";

/** All of a company's uploaded text together: about 100k tokens of prompt. */
export const MAX_KNOWLEDGE_CHARS = 400_000;
export const MAX_INSTRUCTIONS_CHARS = 20_000;

const count = (value: number) => new Intl.NumberFormat("es").format(value);

const required = (max: number) =>
  z
    .string()
    .trim()
    .min(1, "No puede quedar vacío.")
    .max(max, `Máximo ${count(max)} caracteres.`);
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Máximo ${count(max)} caracteres.`);
const integer = (min: number, max: number) =>
  z
    .number()
    .int("Debe ser un número entero.")
    .min(min, `El mínimo es ${count(min)}.`)
    .max(max, `El máximo es ${count(max)}.`);

function isLocale(value: string): boolean {
  try {
    return Intl.getCanonicalLocales(value).length === 1;
  } catch {
    return false;
  }
}

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const templateNameSchema = z
  .string()
  .trim()
  .min(1, "Selecciona una plantilla aprobada.")
  .max(512, "Máximo 512 caracteres.")
  .regex(
    /^[a-z0-9_]+$/,
    "Usa el nombre exacto de la plantilla aprobada en Meta, con minúsculas, números y guiones bajos.",
  );

const templateLanguageSchema = z
  .string()
  .trim()
  .regex(
    /^[a-z]{2,3}(_[A-Z]{2})?$/,
    "Usa el código de idioma de la plantilla en Meta, por ejemplo es o es_LA.",
  );

const postWindowFollowUpSchema = z
  .strictObject({
    enabled: z.boolean(),
    // Always past WhatsApp's 24-hour window, at most a week.
    delayHours: integer(25, 168),
    sendStartHour: integer(0, 23),
    sendEndHour: integer(1, 24),
    template: z
      .strictObject({
        name: templateNameSchema,
        language: templateLanguageSchema,
        bodyPreview: optional(1_024),
        leadNameFallback: optional(80),
      })
      .nullable(),
  })
  .superRefine((value, issue) => {
    if (value.sendStartHour >= value.sendEndHour)
      issue.addIssue({
        code: "custom",
        path: ["sendEndHour"],
        message: "La hora de fin debe ser posterior a la hora de inicio.",
      });
    if (value.enabled && value.template === null)
      issue.addIssue({
        code: "custom",
        path: ["template"],
        message:
          "Selecciona una plantilla aprobada para activar el seguimiento fuera de las 24 horas.",
      });
  })
  .default(DEFAULT_POST_WINDOW_FOLLOW_UP);

const collectItemSchema = z.strictObject({
  key: z
    .string()
    .trim()
    .max(40, "Máximo 40 caracteres.")
    .regex(
      /^[a-zA-Z][a-zA-Z0-9_]*$/,
      "Usa letras, números y guiones bajos, y empieza con una letra. Por ejemplo, presupuesto.",
    ),
  name: required(60),
  description: required(300),
  required: z.boolean(),
});

const collectSchema = z
  .array(collectItemSchema)
  .min(1, "Agrega al menos un dato para recopilar.")
  .max(MAX_COLLECT_ITEMS, `Máximo ${MAX_COLLECT_ITEMS} datos.`)
  .superRefine((items, issue) => {
    const seen = new Set<string>();
    items.forEach((item, index) => {
      const key = item.key.toLowerCase();
      if (seen.has(key))
        issue.addIssue({
          code: "custom",
          path: [index, "key"],
          message: "Ya hay otro dato con esta clave.",
        });
      seen.add(key);
    });
  });

/**
 * What an operator may save from Configuración. Stricter than `companyConfigSchema`, which stays
 * lenient so a stored config keeps loading. Unknown keys are rejected rather than dropped.
 */
export const editableConfigSchema = z.strictObject({
  assistantName: optional(60),
  language: z
    .string()
    .trim()
    .refine(
      isLocale,
      "Usa un código de idioma válido, por ejemplo es o es-419.",
    ),
  tone: required(2_000),
  timezone: z
    .string()
    .trim()
    .refine(
      isTimeZone,
      "Zona horaria no válida. Ejemplo: America/Caracas o America/Bogota.",
    ),
  defaultCountry: z
    .string()
    .trim()
    .toUpperCase()
    .refine(
      (value) => isSupportedCountry(value),
      "Usa el código de dos letras del país, por ejemplo VE o US.",
    ),
  businessHours: optional(300),
  collect: collectSchema,
  forbiddenTopics: z.strictObject({
    describe: z.array(required(300)).max(30, "Máximo 30 temas."),
  }),
  messages: z.strictObject({
    fallback: required(1_000),
    needsHuman: required(1_000),
    nonText: required(1_000),
    /** Optional so versions saved before it still restore. */
    unavailable: required(1_000).default(DEFAULT_UNAVAILABLE_MESSAGE),
  }),
  maxReplyChars: integer(80, 4_096),
  llm: z.strictObject({
    model: z
      .string()
      .trim()
      .regex(
        /^claude-[a-z0-9.-]+$/,
        "Usa el identificador de un modelo de Anthropic, por ejemplo claude-haiku-5-5.",
      ),
    temperature: z.number().min(0, "El mínimo es 0.").max(1, "El máximo es 1."),
    historyLimit: integer(4, 200),
    timeoutMs: z
      .number()
      .int("Debe ser un número entero.")
      .min(1_000, "El mínimo es 1 segundo.")
      .max(60_000, "El máximo es 60 segundos."),
  }),
  knowledge: z
    .strictObject({
      maxFileBytes: z
        .number()
        .int("Debe ser un número entero.")
        .min(1, "Debe ser mayor que 0.")
        .max(
          MAX_UPLOAD_BYTES,
          `El máximo es ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB.`,
        ),
      maxCharsPerFile: integer(1, MAX_KNOWLEDGE_CHARS),
      maxCharsTotal: integer(1, MAX_KNOWLEDGE_CHARS),
    })
    .refine((limits) => limits.maxCharsPerFile <= limits.maxCharsTotal, {
      path: ["maxCharsPerFile"],
      message: "No puede ser mayor que el máximo de toda la empresa.",
    }),
  crm: z.strictObject({
    provider: z.literal("hubspot"),
    transcriptProperty: z
      .string()
      .trim()
      .max(100, "Máximo 100 caracteres.")
      .regex(
        /^([a-z][a-z0-9_]*)?$/,
        "Usa el nombre interno de la propiedad en HubSpot, con minúsculas, números y guiones bajos.",
      ),
  }),
  whatsapp: z.strictObject({
    welcomeTemplate: z
      .strictObject({
        name: templateNameSchema,
        language: templateLanguageSchema,
        bodyPreview: optional(1_024),
      })
      .nullable(),
    kapsoPlan: z
      .discriminatedUnion("tier", [
        z.strictObject({ tier: z.literal("free") }),
        z.strictObject({ tier: z.literal("pro") }),
        z.strictObject({ tier: z.literal("platform") }),
        z.strictObject({
          tier: z.literal("custom"),
          label: required(60),
          monthlyMessageLimit: integer(1, 100_000_000),
          monthlyPriceUsd: z
            .number()
            .min(0, "El mínimo es 0.")
            .max(100_000, "El máximo es 100.000."),
          overagePerMessageUsd: z
            .number()
            .min(0, "El mínimo es 0.")
            .max(1, "El máximo es 1.")
            .default(0),
        }),
      ])
      .default(DEFAULT_KAPSO_PLAN),
  }),
  stages: z
    .array(
      z.strictObject({
        key: z
          .string()
          .trim()
          .max(40, "Máximo 40 caracteres.")
          .regex(
            /^[a-zA-Z][a-zA-Z0-9_]*$/,
            "Usa letras, números y guiones bajos, y empieza con una letra. Por ejemplo, visita_agendada.",
          ),
        label: required(40),
        color: z.enum(STAGE_COLORS),
        system: z.boolean(),
      }),
    )
    .default(() => DEFAULT_STAGES.map((stage) => ({ ...stage })))
    .superRefine((stages, issue) => {
      const seen = new Set<string>();
      let customCount = 0;
      stages.forEach((stage, index) => {
        const lower = stage.key.toLowerCase();
        if (seen.has(lower)) {
          issue.addIssue({
            code: "custom",
            path: [index, "key"],
            message: "Ya hay otra etapa con esta clave.",
          });
        }
        seen.add(lower);
        const sys = isSystemStage(stage.key);
        if (stage.system !== sys) {
          issue.addIssue({
            code: "custom",
            path: [index, "system"],
            message: sys
              ? "Las etapas base del sistema no pueden dejar de ser del sistema."
              : "Una etapa personalizada no puede marcarse como del sistema.",
          });
        }
        if (sys) {
          const def = DEFAULT_STAGES.find((d) => d.key === stage.key);
          if (def && stage.label !== def.label) {
            issue.addIssue({
              code: "custom",
              path: [index, "label"],
              message: "Las etapas base del asistente son de solo lectura.",
            });
          }
          if (def && stage.color !== def.color) {
            issue.addIssue({
              code: "custom",
              path: [index, "color"],
              message: "Las etapas base del asistente son de solo lectura.",
            });
          }
        } else {
          customCount += 1;
        }
      });
      for (const requiredKey of SYSTEM_STAGE_KEYS) {
        if (!stages.some((stage) => stage.key === requiredKey)) {
          issue.addIssue({
            code: "custom",
            path: [],
            message: `Falta la etapa base "${requiredKey}".`,
          });
        }
      }
      if (customCount > MAX_CUSTOM_STAGES) {
        issue.addIssue({
          code: "custom",
          path: [],
          message: `Máximo ${MAX_CUSTOM_STAGES} etapas personalizadas.`,
        });
      }
    }),
  followUp: z
    .strictObject({
      enabled: z.boolean(),
      delayHours: integer(1, 20),
      maxCount: integer(1, 2),
    })
    .default(DEFAULT_FOLLOW_UP),
  postWindowFollowUp: postWindowFollowUpSchema,
  inactivity: z
    .strictObject({
      noResponseHours: integer(1, 720).nullable(),
    })
    .default(DEFAULT_INACTIVITY),
}) satisfies z.ZodType<CompanyConfig, unknown>;

/**
 * `Company.name`: what the prompt, Empresas, and the panel call the company. Same limit as when
 * Empresas creates it.
 */
export const companyNameSchema = required(80);

/**
 * Meta's Phone number ID for the company's WhatsApp number (Kapso shows the same id): digits only.
 * It lives on the Company column, not in the config, because inbound webhooks are matched to the
 * company by it. Empty means no number.
 */
export const whatsappPhoneNumberIdSchema = z
  .string()
  .trim()
  .max(64, "Máximo 64 dígitos.")
  .regex(
    /^\d*$/,
    "Son solo números. Es el Phone number ID que muestra Kapso en el número conectado, no el número de teléfono.",
  )
  .nullable()
  .transform((value) => value || null);

function spanishIssue(issue: z.core.$ZodRawIssue): string {
  switch (issue.code) {
    case "invalid_type":
      return issue.input === undefined || issue.input === null
        ? "Completa este campo."
        : "Valor inválido.";
    case "unrecognized_keys":
      return "Este campo no se puede guardar desde Configuración.";
    case "invalid_value":
      return "Valor no permitido.";
    default:
      return "Valor inválido.";
  }
}

/**
 * Turns issues into one message per field, keyed by dotted path. A bad line of a list (forbidden
 * topics) is reported on the list, quoting the line; a bad field of a collect item on that field.
 */
export function fieldErrors(
  issues: z.core.$ZodIssue[],
): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of issues) {
    const paths =
      issue.code === "unrecognized_keys"
        ? issue.keys.map((key) => [...issue.path, key])
        : [issue.path];
    for (const path of paths) {
      const last = path.at(-1);
      const inList = typeof last === "number";
      const name = (inList ? path.slice(0, -1) : path).join(".") || "input";
      const quoted =
        inList && typeof issue.input === "string"
          ? `"${issue.input.slice(0, 60)}": `
          : "";
      fields[name] ??= `${quoted}${issue.message}`;
    }
  }
  return fields;
}

export function invalidSettings(
  fields: Record<string, string>,
  status = 400,
): HttpError {
  return new HttpError(
    status,
    status === 400
      ? "Revisa los campos marcados."
      : "Esa versión no pasa la validación actual. Revisa los campos marcados.",
    status === 400 ? "invalid_config" : "invalid_version",
    fields,
  );
}

/** Parses settings input with Spanish per-field errors. `status` is 422 when it is a stored version. */
export function parseSettingsInput<T extends z.ZodType>(
  schema: T,
  value: unknown,
  status = 400,
): z.infer<T> {
  const result = schema.safeParse(value, {
    error: spanishIssue,
    reportInput: true,
  });
  if (result.success) return result.data;
  throw invalidSettings(fieldErrors(result.error.issues), status);
}

export function parseEditableConfig(
  value: unknown,
  status = 400,
): CompanyConfig {
  return parseSettingsInput(editableConfigSchema, value, status);
}
