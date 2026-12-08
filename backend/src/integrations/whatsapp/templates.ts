/**
 * Approved WhatsApp message templates, parsed once from Meta's template object (which Kapso returns
 * unchanged) into the shape the panel and the senders use. Only templates whose dynamic parts are
 * body text variables can be sent; the rest carry `unsupportedReason`.
 */

export type TemplateVariable = {
  /** `"1"`, `"2"`… for positional templates; the parameter name for named ones. */
  key: string;
  named: boolean;
  /** Meta's sample value from the template submission, when it has one. */
  example: string | null;
};

export type WhatsAppTemplate = {
  name: string;
  language: string;
  /** Meta's approval status: `APPROVED`, `PENDING`, `REJECTED`, `PAUSED`, or `DISABLED`. */
  status: string;
  /** Meta's category: `MARKETING`, `UTILITY`, or `AUTHENTICATION`. */
  category: string;
  headerText: string | null;
  bodyText: string;
  footerText: string | null;
  /** Body variables in the order they are sent. */
  variables: TemplateVariable[];
  /** Why the panel cannot send it with body text alone; null when it can. */
  unsupportedReason: string | null;
};

export type TemplateBodyParameter = { text: string; parameterName?: string };

/** Meta's limit for one template body parameter, as the panel enforces it. */
export const MAX_TEMPLATE_PARAMETER_CHARS = 1024;

const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

const BODY_ONLY =
  "Desde el panel solo se pueden completar las variables del cuerpo.";

const MEDIA_HEADERS: Record<string, string> = {
  IMAGE: "una imagen",
  VIDEO: "un video",
  DOCUMENT: "un documento",
  LOCATION: "una ubicación",
};

/** Buttons that need nothing at send time. URL ones only while their link has no variable. */
const STATIC_BUTTONS = new Set([
  "QUICK_REPLY",
  "URL",
  "PHONE_NUMBER",
  "VOICE_CALL",
]);

const UNSUPPORTED_COMPONENTS: Record<string, string> = {
  CAROUSEL: `La plantilla es un carrusel. ${BODY_ONLY}`,
  LIMITED_TIME_OFFER: `La plantilla es una oferta por tiempo limitado. ${BODY_ONLY}`,
};

type RawComponent = {
  type?: unknown;
  format?: unknown;
  text?: unknown;
  example?: unknown;
  buttons?: unknown;
};

type RawButton = { type?: unknown; url?: unknown };

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value : null;

const upper = (value: unknown): string =>
  typeof value === "string" ? value.toUpperCase() : "";

const hasPlaceholder = (value: string) => /\{\{[^{}]*\}\}/.test(value);

function placeholderKeys(value: string): string[] {
  const keys: string[] = [];
  for (const match of value.matchAll(PLACEHOLDER)) {
    const key = match[1]!;
    if (!keys.includes(key)) keys.push(key);
  }
  return keys;
}

function bodyVariables(
  body: RawComponent,
  bodyText: string,
  namedFormat: boolean,
): TemplateVariable[] {
  const example = record(body.example);
  const positionalExamples = Array.isArray(example?.body_text)
    ? (example.body_text as unknown[])[0]
    : null;
  const namedExamples = Array.isArray(example?.body_text_named_params)
    ? (example.body_text_named_params as unknown[])
    : [];
  const variables = placeholderKeys(bodyText).map((key): TemplateVariable => {
    const named = namedFormat || !/^\d+$/.test(key);
    const sample = named
      ? record(namedExamples.find((item) => record(item)?.param_name === key))
          ?.example
      : Array.isArray(positionalExamples)
        ? positionalExamples[Number(key) - 1]
        : null;
    return {
      key,
      named,
      example: typeof sample === "string" && sample ? sample : null,
    };
  });
  // Meta reads positional parameters by number, not by where they appear in the text.
  return variables.every((variable) => !variable.named)
    ? variables.sort((a, b) => Number(a.key) - Number(b.key))
    : variables;
}

function unsupportedReasonOf(
  components: RawComponent[],
  header: RawComponent | undefined,
): string | null {
  for (const component of components) {
    const reason = UNSUPPORTED_COMPONENTS[upper(component.type)];
    if (reason) return reason;
  }
  if (header) {
    const format = upper(header.format) || "TEXT";
    if (format !== "TEXT")
      return `La plantilla lleva ${MEDIA_HEADERS[format] ?? "contenido multimedia"} en el encabezado. Desde el panel solo se pueden enviar plantillas de texto.`;
    const headerText = text(header.text);
    if (headerText && hasPlaceholder(headerText))
      return `El encabezado de la plantilla tiene una variable. ${BODY_ONLY}`;
  }
  const buttons = components
    .filter((component) => upper(component.type) === "BUTTONS")
    .flatMap((component) =>
      Array.isArray(component.buttons) ? (component.buttons as unknown[]) : [],
    )
    .map((button) => (record(button) ?? {}) as RawButton);
  for (const button of buttons) {
    const type = upper(button.type);
    if (!STATIC_BUTTONS.has(type))
      return `La plantilla tiene un botón que necesita datos al enviarla (código, formulario o catálogo). ${BODY_ONLY}`;
    if (
      type === "URL" &&
      typeof button.url === "string" &&
      hasPlaceholder(button.url)
    )
      return `Un botón de la plantilla lleva un enlace con variable. ${BODY_ONLY}`;
  }
  return null;
}

/** One item of Meta's List message templates. Null when it has no name, language, or body text. */
export function parseMetaTemplate(raw: unknown): WhatsAppTemplate | null {
  const item = record(raw);
  if (!item) return null;
  const name = text(item.name)?.trim();
  const language = text(item.language)?.trim();
  if (!name || !language) return null;
  const components = (
    Array.isArray(item.components) ? (item.components as unknown[]) : []
  )
    .map(record)
    .filter((component): component is RawComponent => component !== null);
  const find = (type: string) =>
    components.find((component) => upper(component.type) === type);
  const body = find("BODY");
  const bodyText = body ? text(body.text) : null;
  if (!body || !bodyText) return null;
  const header = find("HEADER");
  const headerFormat = upper(header?.format) || "TEXT";
  return {
    name,
    language,
    status: upper(item.status) || "APPROVED",
    category: upper(item.category) || "MARKETING",
    headerText: header && headerFormat === "TEXT" ? text(header.text) : null,
    bodyText,
    footerText: text(find("FOOTER")?.text),
    variables: bodyVariables(
      body,
      bodyText,
      upper(item.parameter_format) === "NAMED",
    ),
    unsupportedReason: unsupportedReasonOf(components, header),
  };
}

/** Meta refuses template parameters with newlines, tabs, or more than 4 spaces in a row (132018). */
export function sanitizeTemplateParameter(value: string): string {
  return value
    .replace(/\r\n|[\r\n\t]/g, " ")
    .replace(/ {4,}/g, " ")
    .trim();
}

/** The text the lead receives, for the transcript: header, body with its values, and footer. */
export function renderTemplateText(
  template: Pick<
    WhatsAppTemplate,
    "headerText" | "bodyText" | "footerText" | "variables"
  >,
  values: string[],
): string {
  const valueOf = new Map(
    template.variables.map((variable, index) => [variable.key, values[index]]),
  );
  const body = template.bodyText.replace(
    PLACEHOLDER,
    (placeholder, key: string) => valueOf.get(key) || placeholder,
  );
  return [template.headerText, body, template.footerText]
    .filter((part): part is string => Boolean(part?.trim()))
    .join("\n\n");
}

export class TemplateParameterError extends Error {}

/**
 * Meta's body parameters for these values, in the template's variable order. Undefined when the
 * template has no variables. Throws `TemplateParameterError` with a reason in Spanish.
 */
export function buildTemplateBodyParameters(
  variables: TemplateVariable[],
  rawValues: string[],
): TemplateBodyParameter[] | undefined {
  if (rawValues.length !== variables.length) {
    const expected = variables.length;
    throw new TemplateParameterError(
      `La plantilla tiene ${expected} ${expected === 1 ? "variable" : "variables"} y llegaron ${rawValues.length}.`,
    );
  }
  if (variables.length === 0) return undefined;
  return variables.map((variable, index) => {
    const value = sanitizeTemplateParameter(rawValues[index]!);
    if (!value)
      throw new TemplateParameterError(
        `Completa la variable {{${variable.key}}}.`,
      );
    if (value.length > MAX_TEMPLATE_PARAMETER_CHARS)
      throw new TemplateParameterError(
        `La variable {{${variable.key}}} supera los ${MAX_TEMPLATE_PARAMETER_CHARS} caracteres.`,
      );
    return variable.named
      ? { text: value, parameterName: variable.key }
      : { text: value };
  });
}

/** What the panel lists with `ALLOW_FAKE_INTEGRATIONS` and no Kapso number (development, tests). */
export const FAKE_WHATSAPP_TEMPLATES: WhatsAppTemplate[] = [
  {
    name: "recordatorio_cita",
    language: "es",
    status: "APPROVED",
    category: "UTILITY",
    headerText: null,
    bodyText:
      "Hola {{1}}, te recordamos que un asesor te llamará el {{2}}. Si necesitas cambiar el horario, respóndenos por aquí.",
    footerText: null,
    variables: [
      { key: "1", named: false, example: "Ana" },
      { key: "2", named: false, example: "martes a las 10:00" },
    ],
    unsupportedReason: null,
  },
  {
    name: "retomar_conversacion",
    language: "es",
    status: "APPROVED",
    category: "MARKETING",
    headerText: null,
    bodyText:
      "¡Hola! Te escribimos para retomar tu consulta. ¿Sigues interesado? Responde este mensaje y te ayudamos.",
    footerText: null,
    variables: [],
    unsupportedReason: null,
  },
  {
    name: "seguimiento_consulta",
    language: "es",
    status: "APPROVED",
    category: "MARKETING",
    headerText: "Novedades para ti",
    bodyText:
      "Hola {{1}}, tenemos novedades sobre lo que consultaste. ¿Te gustaría que un asesor te contacte?",
    footerText: "Responde a este mensaje para continuar.",
    variables: [{ key: "1", named: false, example: "Ana" }],
    unsupportedReason: null,
  },
];

/** Sample templates including non-approved and unsupported examples for Configuración in dev. */
export const FAKE_ALL_WHATSAPP_TEMPLATES: WhatsAppTemplate[] = [
  ...FAKE_WHATSAPP_TEMPLATES,
  {
    name: "brochure_proyecto",
    language: "es",
    status: "APPROVED",
    category: "MARKETING",
    headerText: null,
    bodyText:
      "Hola {{1}}, aquí tienes la presentación actualizada del proyecto.",
    footerText: null,
    variables: [{ key: "1", named: false, example: "Ana" }],
    unsupportedReason:
      "La plantilla lleva una imagen en el encabezado. Desde el panel solo se pueden enviar plantillas de texto.",
  },
  {
    name: "reactivacion_48h",
    language: "es",
    status: "PENDING",
    category: "MARKETING",
    headerText: null,
    bodyText:
      "Hola {{1}}, ¿quedó alguna duda sobre las opciones que vimos? Si quieres, lo retomamos por aquí.",
    footerText: null,
    variables: [{ key: "1", named: false, example: "Ana" }],
    unsupportedReason: null,
  },
];
