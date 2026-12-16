"use client";

import { useMemo, useState, type ReactNode } from "react";
import {
  CircleAlertIcon,
  ExternalLinkIcon,
  RefreshCwIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { cn } from "cn";
import {
  PauseAssistantDialog,
  pausedByDetail,
  useToggleAssistantPaused,
} from "@/components/assistant-pause-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import type { WhatsAppTemplate } from "@/lib/types";
import {
  useMe,
  useSettings,
  useSettingsOptions,
  useWhatsappTemplates,
} from "@/lib/queries";
import { renderWhatsapp } from "@/lib/whatsapp-format";
import {
  templateCategoryLabel,
  templateKey,
  templatePreviewText,
} from "@/lib/whatsapp-templates";
import type { ConfigDraft } from "./config-draft";
import { useConfigEditor } from "./config-editor";
import { CollectEditor } from "./collect-editor";
import { StagesEditor } from "./stages-editor";
import { SearchableSelect, type SearchableOption } from "./searchable-select";
import { Panel, FieldRow, Section, StatusPill } from "@/components/panel";
import type { AssistantSectionId } from "./sections";

type TextKey = {
  [K in keyof ConfigDraft]: ConfigDraft[K] extends string ? K : never;
}[keyof ConfigDraft];

export const fieldId = (key: keyof ConfigDraft) => `config-${key}`;

function TextRow({
  name,
  label,
  hint,
  multiline,
  mono,
  inputMode,
  suffix,
  maxLength,
  placeholder,
  narrow,
  compact,
  disabled,
}: {
  name: TextKey;
  label: ReactNode;
  hint?: ReactNode;
  multiline?: boolean;
  /** A multiline field that starts at one line and grows with its text. */
  compact?: boolean;
  mono?: boolean;
  inputMode?: "numeric" | "decimal";
  suffix?: string;
  maxLength?: number;
  placeholder?: string;
  narrow?: boolean;
  disabled?: boolean;
}) {
  const { draft, errors, set } = useConfigEditor();
  const id = fieldId(name);
  const error = errors[name];
  const value = draft[name];
  const common = {
    id,
    value,
    maxLength,
    placeholder,
    disabled,
    spellCheck: mono ? false : undefined,
    "aria-invalid": error ? true : undefined,
  };
  const monoClass = mono ? "font-mono text-base md:text-xs" : undefined;

  let control: ReactNode;
  if (multiline) {
    control = (
      <div className="flex flex-col gap-1.5">
        <Textarea
          {...common}
          className={cn(compact ? "min-h-9" : "min-h-20", monoClass)}
          onChange={(event) => set(name, event.target.value)}
        />
        {maxLength && !compact ? (
          <span className="self-end text-xs text-muted-foreground tabular-nums">
            {formatNumber(value.length)} / {formatNumber(maxLength)}
          </span>
        ) : null}
      </div>
    );
  } else if (suffix) {
    control = (
      <InputGroup className={narrow ? "max-w-56" : undefined}>
        <InputGroupInput
          {...common}
          inputMode={inputMode}
          className={cn("tabular-nums", monoClass)}
          onChange={(event) => set(name, event.target.value)}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupText>{suffix}</InputGroupText>
        </InputGroupAddon>
      </InputGroup>
    );
  } else {
    control = (
      <Input
        {...common}
        inputMode={inputMode}
        className={cn(
          narrow && "max-w-56",
          inputMode && "tabular-nums",
          monoClass,
        )}
        onChange={(event) => set(name, event.target.value)}
      />
    );
  }

  return (
    <FieldRow label={label} hint={hint} htmlFor={id} error={error}>
      {control}
    </FieldRow>
  );
}

function SelectRow({
  name,
  label,
  hint,
  options,
  mono,
}: {
  name: "language" | "timezone" | "defaultCountry" | "model";
  label: string;
  hint?: ReactNode;
  options: SearchableOption[];
  mono?: boolean;
}) {
  const { draft, errors, set } = useConfigEditor();
  const id = fieldId(name);
  return (
    <FieldRow label={label} hint={hint} htmlFor={id} error={errors[name]}>
      <SearchableSelect
        id={id}
        value={draft[name]}
        onValueChange={(value) => set(name, value)}
        options={options}
        invalid={Boolean(errors[name])}
        mono={mono}
      />
    </FieldRow>
  );
}

function useChoices() {
  const options = useSettingsOptions();
  return useMemo(() => {
    const data = options.data;
    return {
      modelSource: data?.models.source,
      languages: (data?.languages ?? []).map((option) => ({
        ...option,
        detail: option.value,
      })),
      timezones: data?.timezones ?? [],
      countries: (data?.countries ?? []).map((option) => ({
        value: option.value,
        label: option.label,
        detail: `${option.value} · +${option.callingCode}`,
      })),
      models: (data?.models.options ?? []).map((option) => ({
        value: option.value,
        label: option.legacy ? `${option.label} (anterior)` : option.label,
        detail: option.value,
        supportsTemperature: option.supportsTemperature,
      })),
    };
  }, [options.data]);
}

function AssistantStatusPanel() {
  const settings = useSettings();
  const me = useMe();
  const [confirming, setConfirming] = useState(false);
  const { toggle, isPending } = useToggleAssistantPaused();
  const assistant = settings.data?.assistant;
  const paused =
    assistant?.paused ?? me.data?.company?.assistantPaused ?? undefined;
  const pausedAt = assistant?.pausedAt ?? me.data?.company?.assistantPausedAt;
  const pausedByEmail =
    assistant?.pausedByEmail ?? me.data?.company?.assistantPausedByEmail;
  const detail = paused ? pausedByDetail(pausedAt, pausedByEmail) : null;

  return (
    <>
      <Panel
        className={cn(
          paused && "ring-destructive/30 dark:ring-1 dark:ring-destructive/25",
        )}
      >
        <div className="flex items-start justify-between gap-6 px-5 py-4 sm:items-center">
          <div className="flex min-w-0 max-w-xl flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <Label
                htmlFor="assistant-active"
                className="font-heading text-[15px] leading-snug font-semibold tracking-tight"
              >
                Responder automáticamente
              </Label>
              {paused !== undefined ? (
                <StatusPill tone={paused ? "error" : "ok"}>
                  {paused ? "Pausado" : "Respondiendo"}
                </StatusPill>
              ) : null}
            </div>
            <p className="text-[13px] leading-relaxed text-pretty text-muted-foreground">
              {paused
                ? "No responde mensajes de WhatsApp ni envía bienvenidas de formularios. Los mensajes se siguen guardando y puedes responder manualmente."
                : "Responde mensajes de WhatsApp y envía bienvenidas de formularios automáticamente."}
            </p>
          </div>
          <Switch
            id="assistant-active"
            checked={paused === false}
            disabled={paused === undefined || isPending}
            onCheckedChange={(checked) => {
              if (checked) toggle(false);
              else setConfirming(true);
            }}
            className="mt-0.5 shrink-0 sm:mt-0"
          />
        </div>
        {detail ? (
          <div className="bg-destructive/[0.04] px-5 py-2.5 text-xs text-muted-foreground">
            {detail}
          </div>
        ) : null}
      </Panel>
      <PauseAssistantDialog
        open={confirming}
        onOpenChange={setConfirming}
        pending={isPending}
        onConfirm={() => toggle(true, () => setConfirming(false))}
      />
    </>
  );
}

function GeneralSection() {
  const choices = useChoices();
  const { draft } = useConfigEditor();
  const company = draft.companyName.trim() || "la empresa";
  const assistant = draft.assistantName.trim();
  return (
    <Section
      title="General"
      description="Identidad, idioma y horarios del asistente."
    >
      <AssistantStatusPanel />
      <Panel>
        <TextRow
          name="companyName"
          label="Nombre de la empresa"
          hint="Nombre visible en el panel y con el que se presenta el asistente."
          placeholder="Mi Empresa"
          maxLength={80}
        />
        <TextRow
          name="assistantName"
          label="Nombre del asistente"
          hint={
            assistant
              ? `Se presenta como "${assistant}, asistente virtual de ${company}".`
              : `Opcional. Si está vacío, se presenta como asistente virtual de ${company}.`
          }
          placeholder="Sofía"
          maxLength={60}
        />
        <SelectRow
          name="language"
          label="Idioma"
          hint="Idioma de las respuestas y fechas."
          options={choices.languages}
        />
        <SelectRow
          name="timezone"
          label="Zona horaria"
          hint="Zona horaria para el asistente y las llamadas."
          options={choices.timezones}
        />
        <SelectRow
          name="defaultCountry"
          label="País de los teléfonos"
          hint="Para interpretar números sin código de país."
          options={choices.countries}
        />
        <TextRow
          name="businessHours"
          label="Horario para llamadas"
          hint="Horario de atención de los asesores (opcional)."
          placeholder="Lunes a viernes de 9 a 18 h"
          maxLength={300}
        />
      </Panel>
    </Section>
  );
}

function ConversationSection() {
  return (
    <Section
      title="Conversación"
      description="Estilo de respuesta y datos que recopila el asistente."
    >
      <Panel title="Estilo">
        <TextRow
          name="tone"
          label="Tono"
          hint="Formalidad, uso de emojis y qué evitar."
          multiline
          maxLength={2000}
        />
        <TextRow
          name="maxReplyChars"
          label="Largo máximo"
          hint="Entre 80 y 4.096 caracteres."
          inputMode="numeric"
          suffix="caracteres"
          narrow
        />
      </Panel>
      <CollectEditor />
    </Section>
  );
}

function StagesSection() {
  return (
    <Section
      title="Etapas"
      description="Configura el pipeline de Conversaciones para tu empresa."
    >
      <StagesEditor />
    </Section>
  );
}

function FollowUpSection() {
  const { draft, set } = useConfigEditor();
  return (
    <Section
      title="Seguimiento"
      description="Recordatorios automáticos dentro y fuera de las 24 h de WhatsApp, y cierre por inactividad."
    >
      <Panel
        title="Seguimiento automático (dentro de 24 h)"
        description="Si un lead en Calificando deja de responder, el asistente redacta un recordatorio breve y contextual dentro de la ventana gratuita de 24 horas."
        actions={
          <Switch
            id={fieldId("followUpEnabled")}
            aria-label="Activar seguimiento automático"
            checked={draft.followUpEnabled}
            onCheckedChange={(checked) => set("followUpEnabled", checked)}
          />
        }
      >
        {draft.followUpEnabled ? (
          <>
            <TextRow
              name="followUpDelayHours"
              label="Esperar antes de escribir"
              hint="Horas sin respuesta del lead antes de enviar un seguimiento (entre 1 y 20 h)."
              inputMode="numeric"
              suffix="horas"
              narrow
            />
            <TextRow
              name="followUpMaxCount"
              label="Máximo de seguimientos"
              hint="Cuántos recordatorios enviar por cada silencio del lead (1 o 2)."
              inputMode="numeric"
              suffix="intentos"
              narrow
            />
          </>
        ) : (
          <p className="px-5 py-4 text-sm text-muted-foreground">
            Desactivado. El asistente solo responde cuando el lead vuelve a
            escribir.
          </p>
        )}
      </Panel>

      <Panel
        title="Sin respuesta por inactividad"
        description="Mueve automáticamente a Sin respuesta las conversaciones en Calificando que llevan tiempo sin actividad. Si el lead vuelve a escribir, retoma la calificación."
        actions={
          <Switch
            id={fieldId("noResponseEnabled")}
            aria-label="Marcar leads inactivos como Sin respuesta"
            checked={draft.noResponseEnabled}
            onCheckedChange={(checked) => set("noResponseEnabled", checked)}
          />
        }
      >
        {draft.noResponseEnabled ? (
          <TextRow
            name="noResponseHours"
            label="Marcar tras"
            hint="Horas desde el último mensaje antes de pasar a Sin respuesta (entre 1 y 720 h)."
            inputMode="numeric"
            suffix="horas"
            narrow
          />
        ) : (
          <p className="px-5 py-4 text-sm text-muted-foreground">
            Desactivado. Los leads en Calificando no cambian de etapa por
            inactividad.
          </p>
        )}
      </Panel>

      <PostWindowFollowUpPanel />
    </Section>
  );
}

const hourLabel = (hour: number) => `${String(hour).padStart(2, "0")}:00`;
const START_HOURS: SearchableOption[] = Array.from(
  { length: 24 },
  (_, hour) => ({
    value: String(hour),
    label: hourLabel(hour),
  }),
);
const END_HOURS: SearchableOption[] = Array.from(
  { length: 24 },
  (_, index) => ({
    value: String(index + 1),
    label: hourLabel(index + 1),
  }),
);

/** Approved, body-only, and at most one variable, which the lead's name fills. */
const isPostWindowEligible = (template: WhatsAppTemplate) =>
  template.status === "APPROVED" &&
  template.unsupportedReason === null &&
  template.variables.length <= 1;

/** One approved template once WhatsApp's 24-hour window has closed. Fields of the config draft. */
function PostWindowFollowUpPanel() {
  const { draft, errors, set } = useConfigEditor();
  const enabled = draft.postWindowFollowUpEnabled;
  const templates = useWhatsappTemplates(enabled);
  const eligible = useMemo(
    () =>
      templates.isError
        ? []
        : (templates.data?.templates ?? []).filter(isPostWindowEligible),
    [templates.data?.templates, templates.isError],
  );
  const options = useMemo<SearchableOption[]>(
    () =>
      eligible.map((template) => ({
        value: templateKey(template),
        label: template.name,
        detail: `${template.language} · ${templateCategoryLabel(template.category)} · ${
          template.variables.length === 0
            ? "(sin variables)"
            : "(1 variable: nombre del lead)"
        }`,
      })),
    [eligible],
  );
  const savedName = draft.postWindowTemplateName.trim();
  const savedLanguage = draft.postWindowTemplateLanguage.trim();
  const matchedTemplate =
    eligible.find(
      (template) =>
        template.name === savedName && template.language === savedLanguage,
    ) ?? null;
  const notConfigured =
    templates.error instanceof ApiError &&
    templates.error.code === "whatsapp_not_configured";
  const templateError =
    errors.postWindowTemplateName ??
    errors.postWindowTemplateLanguage ??
    errors.postWindowTemplateBody;
  const hoursError =
    errors.postWindowSendStartHour ?? errors.postWindowSendEndHour;
  const needsFallback = matchedTemplate
    ? matchedTemplate.variables.length === 1
    : Boolean(draft.postWindowLeadNameFallback.trim()) ||
      /\{\{[^{}]+\}\}/.test(draft.postWindowTemplateBody);

  const applyTemplate = (key: string) => {
    const picked = eligible.find((template) => templateKey(template) === key);
    if (!picked) return;
    set("postWindowTemplateName", picked.name);
    set("postWindowTemplateLanguage", picked.language);
    set("postWindowTemplateBody", clipUtf16(templatePreviewText(picked), 1024));
    if (picked.variables.length === 0) set("postWindowLeadNameFallback", "");
  };

  const refresh = (
    <Button
      type="button"
      variant="outline"
      size="icon"
      aria-label="Actualizar plantillas"
      disabled={templates.isFetching}
      onClick={() => void templates.refetch()}
    >
      <RefreshCwIcon className={cn(templates.isFetching && "animate-spin")} />
    </Button>
  );

  let picker: ReactNode;
  if (templates.isPending) {
    picker = <Skeleton className="h-9 w-full" />;
  } else if (notConfigured) {
    picker = (
      <p className="text-sm text-muted-foreground">
        Conecta WhatsApp primero: guarda el Phone number ID y la clave de API de
        Kapso en Integraciones → WhatsApp (Kapso) para listar las plantillas
        aprobadas de este número.
      </p>
    );
  } else if (templates.isError) {
    picker = (
      <div className="flex items-start gap-2">
        <p className="flex flex-1 items-start gap-2 text-sm text-destructive">
          <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
          <span>{templates.error.message}</span>
        </p>
        {refresh}
      </div>
    );
  } else {
    picker = (
      <div className="flex min-w-0 gap-2">
        <div className="min-w-0 flex-1">
          <SearchableSelect
            id={fieldId("postWindowTemplateName")}
            value={matchedTemplate ? templateKey(matchedTemplate) : ""}
            onValueChange={applyTemplate}
            options={options}
            placeholder={
              eligible.length > 0
                ? "Selecciona una plantilla aprobada…"
                : "No hay plantillas aprobadas que se puedan usar"
            }
            invalid={Boolean(templateError)}
            mono
          />
        </div>
        {refresh}
      </div>
    );
  }

  return (
    <Panel
      title="Seguimiento fuera de las 24 horas"
      description="Envía como máximo una plantilla aprobada de WhatsApp si el lead en Calificando o Sin respuesta sigue sin responder pasadas las 24 horas."
      actions={
        <Switch
          id={fieldId("postWindowFollowUpEnabled")}
          aria-label="Activar seguimiento fuera de las 24 horas"
          checked={enabled}
          onCheckedChange={(checked) =>
            set("postWindowFollowUpEnabled", checked)
          }
        />
      }
    >
      {enabled ? (
        <>
          <div className="px-5 py-4">
            <Alert role="note">
              <TriangleAlertIcon className="text-primary" />
              <AlertDescription className="text-foreground/90">
                Meta cobra cada plantilla enviada (en Uruguay, aprox. USD 0,085
                por envío de marketing). Se envía como máximo una vez por cada
                silencio del lead y nunca a hilos pausados ni derivados a
                ventas.
              </AlertDescription>
            </Alert>
          </div>

          <FieldRow
            label="Plantilla"
            hint="Plantillas aprobadas en Meta, de solo texto, sin variables o con una variable para el nombre del lead."
            htmlFor={fieldId("postWindowTemplateName")}
            error={templateError}
          >
            {picker}
            {templates.isSuccess && savedName && !matchedTemplate ? (
              <p
                role="alert"
                className="flex items-start gap-1.5 text-xs text-destructive"
              >
                <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                <span>
                  La plantilla guardada ({savedName}
                  {savedLanguage ? ` · ${savedLanguage}` : ""}) ya no está
                  aprobada en Kapso/Meta o no se puede enviar automáticamente.
                  Elige otra de la lista; mientras tanto no se envía nada.
                </span>
              </p>
            ) : null}
            {savedName ? (
              <div className="flex flex-col gap-1 rounded-xl bg-muted/50 px-3.5 py-2.5 text-[13px] leading-relaxed dark:bg-muted/30">
                {matchedTemplate || draft.postWindowTemplateBody.trim() ? (
                  <p className="wrap-break-word whitespace-pre-wrap text-foreground/90">
                    {renderWhatsapp(
                      matchedTemplate
                        ? templatePreviewText(matchedTemplate)
                        : draft.postWindowTemplateBody,
                    )}
                  </p>
                ) : (
                  <p className="text-muted-foreground">
                    Sin vista previa guardada.
                  </p>
                )}
              </div>
            ) : null}
          </FieldRow>

          {needsFallback ? (
            <TextRow
              name="postWindowLeadNameFallback"
              label="Texto de respaldo si el lead no tiene nombre"
              hint={`Completa {{${matchedTemplate?.variables[0]?.key ?? "1"}}} cuando el lead no tiene nombre en WhatsApp. Si lo dejas vacío, a esos leads no se les envía la plantilla.`}
              placeholder="cliente"
              maxLength={80}
              narrow
            />
          ) : null}

          <TextRow
            name="postWindowDelayHours"
            label="Esperar antes de enviar"
            hint="Entre 25 y 168 horas desde el último mensaje."
            inputMode="numeric"
            suffix="horas"
            narrow
          />

          <FieldRow
            label="Franja horaria de envío"
            hint={`Se evalúa en la zona horaria configurada (${draft.timezone}). Si el plazo vence fuera de horario, se envía al abrir la franja.`}
            htmlFor={fieldId("postWindowSendStartHour")}
            error={hoursError}
          >
            <div className="flex max-w-80 items-center gap-2">
              <div className="min-w-0 flex-1">
                <SearchableSelect
                  id={fieldId("postWindowSendStartHour")}
                  value={draft.postWindowSendStartHour}
                  onValueChange={(value) =>
                    set("postWindowSendStartHour", value)
                  }
                  options={START_HOURS}
                  invalid={Boolean(errors.postWindowSendStartHour)}
                />
              </div>
              <span className="text-sm text-muted-foreground">a</span>
              <div className="min-w-0 flex-1">
                <SearchableSelect
                  id={fieldId("postWindowSendEndHour")}
                  value={draft.postWindowSendEndHour}
                  onValueChange={(value) => set("postWindowSendEndHour", value)}
                  options={END_HOURS}
                  invalid={Boolean(errors.postWindowSendEndHour)}
                />
              </div>
            </div>
          </FieldRow>
        </>
      ) : (
        <p className="px-5 py-4 text-sm text-muted-foreground">
          Desactivado. Pasadas las 24 horas, solo un asesor puede volver a
          escribir al lead, con una plantilla desde la conversación.
        </p>
      )}
    </Panel>
  );
}

function ForbiddenSection() {
  const { draft } = useConfigEditor();
  const topics = draft.forbiddenDescribe
    .split("\n")
    .filter((line) => line.trim());
  return (
    <Section
      title="Temas prohibidos"
      description="Temas sobre los que el asistente no responderá. Si un lead pregunta por alguno, envía el mensaje fijo y se detiene."
    >
      <Panel>
        <TextRow
          name="forbiddenDescribe"
          label="Temas"
          hint={`Uno por línea, en lenguaje simple${
            topics.length ? ` (${topics.length})` : ""
          }.`}
          placeholder="Ej.: descuentos no autorizados, garantías o asesoría legal."
          multiline
        />
      </Panel>
    </Section>
  );
}

function MessagesSection() {
  return (
    <Section
      title="Mensajes fijos"
      description="Respuestas exactas que se envían sin pasar por el modelo."
    >
      <Panel>
        <TextRow
          name="needsHuman"
          label="Hace falta un asesor"
          hint="Se envía ante temas prohibidos, quejas o consultas que requieren a una persona."
          multiline
          maxLength={1000}
        />
        <TextRow
          name="fallback"
          label="Respaldo"
          hint="Se envía si el modelo falla o no responde a tiempo."
          multiline
          maxLength={1000}
        />
        <TextRow
          name="nonText"
          label="Adjuntos no compatibles"
          hint="Se envía cuando el lead manda un audio sin transcripción, video, sticker u otro adjunto que el asistente no puede leer."
          multiline
          maxLength={1000}
        />
        <TextRow
          name="unavailable"
          label="Mensaje no recibido"
          hint="Se envía cuando WhatsApp avisa que el mensaje del lead no llegó (error 131060 de Meta) y hay que pedirle que lo reenvíe."
          multiline
          maxLength={1000}
        />
      </Panel>
    </Section>
  );
}

function clipUtf16(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  let result = "";
  for (const char of text) {
    if (result.length + char.length > maxLength) break;
    result += char;
  }
  return result;
}

/** Formularios: the welcome a form lead gets. Fields of the config draft. */
export function WelcomeTemplatePanel() {
  const { draft, errors, set } = useConfigEditor();
  const templates = useWhatsappTemplates(draft.welcomeEnabled);
  const allApproved = useMemo(
    () => (templates.isError ? [] : (templates.data?.templates ?? [])),
    [templates.data?.templates, templates.isError],
  );
  const eligible = useMemo(
    () =>
      allApproved.filter(
        (template) =>
          template.variables.length === 0 &&
          template.unsupportedReason === null,
      ),
    [allApproved],
  );
  const options = useMemo<SearchableOption[]>(
    () =>
      eligible.map((template) => ({
        value: templateKey(template),
        label: template.name,
        detail: `${template.language} · ${templateCategoryLabel(template.category)}`,
      })),
    [eligible],
  );
  const savedName = draft.templateName.trim();
  const savedLanguage = draft.templateLanguage.trim();
  const matchedTemplate = useMemo(
    () =>
      eligible.find(
        (template) =>
          template.name === savedName && template.language === savedLanguage,
      ) ?? null,
    [eligible, savedName, savedLanguage],
  );
  const selectedKey = matchedTemplate ? templateKey(matchedTemplate) : "";
  const notConfigured =
    templates.error instanceof ApiError &&
    templates.error.code === "whatsapp_not_configured";
  const templateError =
    errors.templateName ??
    errors.templateLanguage ??
    errors.templateBody ??
    errors.welcomeEnabled;

  const applyTemplate = (key: string) => {
    const picked = eligible.find((template) => templateKey(template) === key);
    if (!picked) return;
    set("templateName", picked.name);
    set("templateLanguage", picked.language);
    set("templateBody", clipUtf16(templatePreviewText(picked), 1024));
  };

  return (
    <Panel
      title="Bienvenida a leads de formulario"
      description="Plantilla aprobada en Meta (sin variables) que se envía una vez a leads de formulario."
      actions={
        <Switch
          id={fieldId("welcomeEnabled")}
          aria-label="Enviar bienvenida a leads de formulario"
          checked={draft.welcomeEnabled}
          onCheckedChange={(checked) => set("welcomeEnabled", checked)}
        />
      }
    >
      {draft.welcomeEnabled ? (
        <>
          {templates.isPending ? (
            <FieldRow
              label="Plantilla"
              hint="Cargando plantillas aprobadas desde WhatsApp…"
            >
              <Skeleton className="h-9 w-full" />
            </FieldRow>
          ) : notConfigured ? (
            <div className="flex flex-col gap-1.5 px-5 py-4 text-sm">
              <p className="font-medium text-foreground">
                Conecta WhatsApp primero para elegir una plantilla
              </p>
              <p className="text-muted-foreground">
                Guarda el Phone number ID y la clave de API de Kapso en
                Integraciones → WhatsApp (Kapso) para listar las plantillas
                aprobadas de este número.
              </p>
              {templateError ? (
                <p className="text-xs text-destructive">{templateError}</p>
              ) : null}
            </div>
          ) : templates.isError ? (
            <div
              role="alert"
              className="flex flex-col items-start gap-3 px-5 py-4 text-sm"
            >
              <p className="flex items-start gap-2 text-destructive">
                <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
                <span>{templates.error.message}</span>
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={templates.isFetching}
                onClick={() => void templates.refetch()}
              >
                <RefreshCwIcon
                  className={cn(templates.isFetching && "animate-spin")}
                />
                Reintentar
              </Button>
            </div>
          ) : eligible.length === 0 ? (
            <div className="flex flex-col items-start gap-2.5 px-5 py-4 text-sm">
              <p className="font-medium text-foreground">
                {allApproved.length > 0
                  ? "No hay plantillas aprobadas sin variables"
                  : "No hay plantillas aprobadas en esta cuenta"}
              </p>
              <p className="text-muted-foreground">
                {allApproved.length > 0
                  ? "Las plantillas de bienvenida para formularios no admiten variables ni encabezados multimedia. Crea una plantilla de solo texto en Kapso o Meta."
                  : "Crea y aprueba una plantilla sin variables en Kapso o en WhatsApp Manager de Meta para poder seleccionarla aquí."}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={templates.isFetching}
                  onClick={() => void templates.refetch()}
                >
                  <RefreshCwIcon
                    className={cn(templates.isFetching && "animate-spin")}
                  />
                  Actualizar
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  nativeButton={false}
                  render={
                    <a
                      href="https://app.kapso.ai"
                      target="_blank"
                      rel="noopener noreferrer"
                    />
                  }
                >
                  Crear en Kapso
                  <ExternalLinkIcon />
                </Button>
              </div>
              {templateError ? (
                <p className="text-xs text-destructive">{templateError}</p>
              ) : null}
            </div>
          ) : (
            <FieldRow
              label="Plantilla"
              hint="Solo se muestran plantillas aprobadas en Meta sin variables."
              htmlFor={fieldId("templateName")}
              error={templateError}
            >
              <div className="flex min-w-0 gap-2">
                <div className="min-w-0 flex-1">
                  <SearchableSelect
                    id={fieldId("templateName")}
                    value={selectedKey}
                    onValueChange={applyTemplate}
                    options={options}
                    placeholder="Selecciona una plantilla aprobada…"
                    invalid={Boolean(templateError)}
                    mono
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label="Actualizar plantillas"
                  disabled={templates.isFetching}
                  onClick={() => void templates.refetch()}
                >
                  <RefreshCwIcon
                    className={cn(templates.isFetching && "animate-spin")}
                  />
                </Button>
              </div>
            </FieldRow>
          )}

          {savedName ? (
            <FieldRow
              label="Vista previa"
              hint="Mensaje exacto que recibirá el lead al completar el formulario."
            >
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-xs font-medium break-all">
                    {savedName}
                  </span>
                  {savedLanguage ? (
                    <Badge variant="outline" className="h-5 px-2 text-[11px]">
                      {savedLanguage}
                    </Badge>
                  ) : null}
                  {matchedTemplate ? (
                    <Badge variant="secondary" className="h-5 px-2 text-[11px]">
                      {templateCategoryLabel(matchedTemplate.category)}
                    </Badge>
                  ) : null}
                </div>
                {templates.isSuccess && !matchedTemplate ? (
                  <p className="flex items-start gap-1.5 text-xs text-primary">
                    <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                    <span>
                      Esta plantilla guardada ya no aparece entre las aprobadas
                      sin variables. Elige otra de la lista.
                    </span>
                  </p>
                ) : null}
                <div className="flex flex-col gap-1 rounded-xl bg-muted/50 px-3.5 py-2.5 text-[13px] leading-relaxed dark:bg-muted/30">
                  {matchedTemplate ? (
                    <>
                      {matchedTemplate.headerText ? (
                        <p className="font-semibold wrap-break-word whitespace-pre-wrap">
                          {matchedTemplate.headerText}
                        </p>
                      ) : null}
                      <p className="wrap-break-word whitespace-pre-wrap text-foreground/90">
                        {renderWhatsapp(matchedTemplate.bodyText)}
                      </p>
                      {matchedTemplate.footerText ? (
                        <p className="text-xs wrap-break-word whitespace-pre-wrap text-muted-foreground">
                          {matchedTemplate.footerText}
                        </p>
                      ) : null}
                    </>
                  ) : draft.templateBody.trim() ? (
                    <p className="wrap-break-word whitespace-pre-wrap text-foreground/90">
                      {renderWhatsapp(draft.templateBody)}
                    </p>
                  ) : (
                    <p className="text-muted-foreground">
                      Sin vista previa guardada.
                    </p>
                  )}
                </div>
              </div>
            </FieldRow>
          ) : null}
        </>
      ) : (
        <p className="px-5 py-4 text-sm text-muted-foreground">
          Desactivada. El lead queda registrado, pero no recibe mensaje
          automático.
        </p>
      )}
    </Panel>
  );
}

/** HubSpot: the long-text property that receives the summary. Field of the config draft. */
export function TranscriptPropertyRow() {
  return (
    <TextRow
      name="transcriptProperty"
      label="Propiedad del resumen"
      hint="Nombre interno de la propiedad de texto multilínea en HubSpot. Si está vacío, solo se sincroniza el contacto."
      placeholder="leadscope_resumen"
      mono
      maxLength={100}
    />
  );
}

/** Anthropic: which model answers. Field of the config draft. */
export function ModelRow() {
  const choices = useChoices();
  return (
    <SelectRow
      name="model"
      label="Modelo"
      hint={
        choices.modelSource === "anthropic"
          ? "Modelos disponibles en tu cuenta de Anthropic. Por defecto: claude-haiku-5-5."
          : "Configura tu clave de Anthropic para listar los modelos de tu cuenta. Por defecto: claude-haiku-5-5."
      }
      options={choices.models}
    />
  );
}

function LimitsSection() {
  const { draft, errors } = useConfigEditor();
  const choices = useChoices();
  const selectedModel = choices.models.find(
    (option) => option.value === draft.model,
  );
  const temperatureUnsupported = selectedModel?.supportsTemperature === false;
  return (
    <Section
      title="Respuestas y límites"
      description="Parámetros del modelo y límites de archivos. El modelo se selecciona en Integraciones → Anthropic."
    >
      <Panel title="Respuestas">
        <TextRow
          name="temperature"
          label="Temperatura"
          hint={
            temperatureUnsupported
              ? "Este modelo no admite temperatura personalizada; usa su configuración interna."
              : "De 0 a 1."
          }
          inputMode="decimal"
          disabled={temperatureUnsupported && !errors.temperature}
          narrow
        />
        <TextRow
          name="historyLimit"
          label="Historial"
          hint="Mensajes recientes de contexto (4 a 200)."
          inputMode="numeric"
          suffix="mensajes"
          narrow
        />
        <TextRow
          name="timeoutSeconds"
          label="Espera máxima"
          hint="De 1 a 60."
          inputMode="numeric"
          suffix="s"
          narrow
        />
      </Panel>
      <Panel
        title="Conocimiento"
        description="Los límites deben ser mayores o iguales al contenido actual."
      >
        <TextRow
          name="maxFileMegabytes"
          label="Tamaño por archivo"
          hint="Hasta 50 MB."
          inputMode="decimal"
          suffix="MB"
          narrow
        />
        <TextRow
          name="maxCharsPerFile"
          label="Texto por archivo"
          inputMode="numeric"
          suffix="caracteres"
          narrow
        />
        <TextRow
          name="maxCharsTotal"
          label="Texto en total"
          hint="Hasta 400.000."
          inputMode="numeric"
          suffix="caracteres"
          narrow
        />
      </Panel>
    </Section>
  );
}

export const CONFIG_SECTIONS: Record<AssistantSectionId, () => ReactNode> = {
  general: GeneralSection,
  conversation: ConversationSection,
  stages: StagesSection,
  followup: FollowUpSection,
  forbidden: ForbiddenSection,
  messages: MessagesSection,
  limits: LimitsSection,
};
