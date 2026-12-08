"use client";

import { Fragment, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  ArrowLeftIcon,
  CircleAlertIcon,
  InfoIcon,
  LayoutTemplateIcon,
  RefreshCwIcon,
  SearchIcon,
  SendHorizontalIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useIsMobile } from "@/hooks/use-mobile";
import { useSendTemplate, useWhatsappTemplates } from "@/lib/queries";
import type { Thread, WhatsAppTemplate } from "@/lib/types";
import { cn } from "@/lib/utils";
import { renderWhatsapp } from "@/lib/whatsapp-format";

/** Meta's limit for one body value, as the backend enforces it. */
const MAX_VALUE_CHARS = 1024;

/** The footer's send button submits the variables form, so Enter in a field sends too. */
const FORM_ID = "send-template-form";

const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

const CATEGORY_LABELS: Record<string, string> = {
  MARKETING: "Marketing",
  UTILITY: "Utilidad",
  AUTHENTICATION: "Autenticación",
};

const categoryLabel = (category: string) =>
  CATEGORY_LABELS[category] ??
  category.charAt(0) + category.slice(1).toLowerCase();

/** What the backend sends to Meta: no newlines, tabs, or runs of 4+ spaces. */
const clean = (value: string) =>
  value
    .replace(/\r\n|[\r\n\t]/g, " ")
    .replace(/ {4,}/g, " ")
    .trim();

const templateKey = (template: WhatsAppTemplate) =>
  `${template.name}:${template.language}`;

/**
 * The body with its values; filled variables are substituted before WhatsApp formatting runs so
 * `*{{1}}*` renders bold like WhatsApp and `ChatTranscript`, while empty variables stay highlighted.
 */
function previewBody(template: WhatsAppTemplate, values: string[]): ReactNode {
  const valueOf = new Map(
    template.variables.map((variable, index) => [
      variable.key,
      clean(values[index] ?? ""),
    ]),
  );
  const parts: ReactNode[] = [];
  let buffer = "";
  let last = 0;
  const flush = (key: string) => {
    if (!buffer) return;
    parts.push(<Fragment key={key}>{renderWhatsapp(buffer)}</Fragment>);
    buffer = "";
  };
  for (const match of template.bodyText.matchAll(PLACEHOLDER)) {
    const start = match.index ?? 0;
    if (start > last) buffer += template.bodyText.slice(last, start);
    const value = valueOf.get(match[1]!);
    if (value) {
      buffer += value;
    } else {
      flush(`t${start}`);
      parts.push(
        <mark
          key={`v${start}`}
          className="rounded bg-white/25 px-1 font-mono text-[0.85em] text-inherit"
        >
          {match[0]}
        </mark>,
      );
    }
    last = start + match[0].length;
  }
  if (last < template.bodyText.length) buffer += template.bodyText.slice(last);
  flush("tend");
  return parts;
}

/**
 * Enviar plantilla: picks one of the number's approved WhatsApp templates, fills its body
 * variables, and sends it to the lead. It works after the 24-hour window, which free text does not.
 */
export function SendTemplateDialog({
  thread,
  open,
  onOpenChange,
}: {
  thread: Thread;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const isMobile = useIsMobile();
  const send = useSendTemplate(thread.id);
  const handleOpenChange = (next: boolean) => {
    if (!next && send.isPending) return;
    onOpenChange(next);
  };

  if (isMobile) {
    return (
      <Sheet open={open} onOpenChange={handleOpenChange}>
        <SheetContent
          side="bottom"
          showCloseButton={!send.isPending}
          className="gap-0 p-0 data-[side=bottom]:max-h-[88dvh] data-[side=bottom]:pb-0"
        >
          <div
            aria-hidden
            className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-muted-foreground/30"
          />
          {open ? (
            <TemplateSender
              thread={thread}
              send={send}
              isMobile
              onDone={() => onOpenChange(false)}
            />
          ) : null}
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        showCloseButton={!send.isPending}
        className="flex flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
      >
        {open ? (
          <TemplateSender
            thread={thread}
            send={send}
            isMobile={false}
            onDone={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function TemplateSender({
  thread,
  send,
  isMobile,
  onDone,
}: {
  thread: Thread;
  send: ReturnType<typeof useSendTemplate>;
  isMobile: boolean;
  onDone: () => void;
}) {
  const templates = useWhatsappTemplates(true);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<WhatsAppTemplate | null>(null);
  const [values, setValues] = useState<string[]>([]);

  const query = search.trim().toLocaleLowerCase("es");
  const visible = useMemo(
    () =>
      (templates.data?.templates ?? []).filter(
        (template) =>
          !query ||
          template.name.toLocaleLowerCase("es").includes(query) ||
          template.bodyText.toLocaleLowerCase("es").includes(query),
      ),
    [templates.data?.templates, query],
  );

  const pick = (template: WhatsAppTemplate) => {
    setSelected(template);
    setValues(template.variables.map(() => ""));
  };

  const missing = selected
    ? selected.variables.filter((_, index) => !clean(values[index] ?? ""))
        .length
    : 0;
  const canSend = selected !== null && missing === 0 && !send.isPending;

  const submit = () => {
    if (!selected || !canSend) return;
    const wasActive = !thread.paused || thread.needsHuman;
    send.mutate(
      {
        name: selected.name,
        language: selected.language,
        parameters: values.map(clean),
      },
      {
        onSuccess: ({ message }) => {
          if (message.status === "failed") {
            toast.error(
              `WhatsApp no envió la plantilla${message.error ? `: ${message.error}` : "."}`,
            );
          } else {
            toast.success(
              wasActive
                ? "Plantilla enviada. Asistente pausado en esta conversación."
                : "Plantilla enviada.",
            );
          }
          onDone();
        },
        onError: (error) => toast.error(error.message),
      },
    );
  };

  const Header = isMobile ? SheetHeader : DialogHeader;
  const Title = isMobile ? SheetTitle : DialogTitle;
  const Description = isMobile ? SheetDescription : DialogDescription;
  const Footer = isMobile ? SheetFooter : DialogFooter;

  return (
    <>
      <Header
        className={cn(
          "shrink-0 border-b pr-12",
          isMobile ? "px-4 pt-2.5 pb-3" : "p-4",
        )}
      >
        <Title className={isMobile ? "text-lg leading-tight" : undefined}>
          Enviar plantilla
        </Title>
        <Description>
          Pasadas 24 horas desde el último mensaje del lead, WhatsApp solo
          permite escribirle con una plantilla aprobada por Meta.
        </Description>
      </Header>
      {selected ? (
        <TemplateForm
          thread={thread}
          template={selected}
          values={values}
          onChange={setValues}
          onBack={() => setSelected(null)}
          disabled={send.isPending}
          isMobile={isMobile}
          onSubmit={submit}
        />
      ) : (
        <TemplateList
          templates={visible}
          total={templates.data?.templates.length ?? 0}
          search={search}
          onSearch={setSearch}
          loading={templates.isPending}
          refreshing={templates.isFetching}
          error={templates.error}
          isMobile={isMobile}
          onRefresh={() => void templates.refetch()}
          onPick={pick}
        />
      )}
      <Footer
        className={cn(
          "mt-0 shrink-0 border-t p-3",
          isMobile &&
            "flex-col-reverse gap-2 pb-[max(0.75rem,var(--safe-bottom))]",
        )}
      >
        <Button
          type="button"
          variant="outline"
          disabled={send.isPending}
          onClick={onDone}
        >
          Cancelar
        </Button>
        {selected ? (
          <Button type="submit" form={FORM_ID} disabled={!canSend}>
            {send.isPending ? <Spinner /> : <SendHorizontalIcon />}
            Enviar plantilla
          </Button>
        ) : null}
      </Footer>
    </>
  );
}

function TemplateList({
  templates,
  total,
  search,
  onSearch,
  loading,
  refreshing,
  error,
  isMobile,
  onRefresh,
  onPick,
}: {
  templates: WhatsAppTemplate[];
  total: number;
  search: string;
  onSearch: (value: string) => void;
  loading: boolean;
  refreshing: boolean;
  error: Error | null;
  isMobile: boolean;
  onRefresh: () => void;
  onPick: (template: WhatsAppTemplate) => void;
}) {
  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b p-3">
        <InputGroup>
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            autoFocus={!isMobile}
            placeholder="Buscar por nombre o texto"
            aria-label="Buscar plantilla"
            value={search}
            onChange={(event) => onSearch(event.target.value)}
          />
        </InputGroup>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="shrink-0 max-md:size-10"
          aria-label="Actualizar plantillas"
          title="Actualizar plantillas"
          disabled={refreshing}
          onClick={onRefresh}
        >
          <RefreshCwIcon className={cn(refreshing && "animate-spin")} />
        </Button>
      </div>
      {error && total > 0 ? (
        <div
          role="alert"
          className="flex shrink-0 items-center gap-2 border-b bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          <CircleAlertIcon className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1">{error.message}</span>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {loading ? (
          <div className="flex flex-col gap-1.5 p-1.5" aria-busy>
            {[0, 1, 2].map((row) => (
              <Skeleton key={row} className="h-16 w-full rounded-lg" />
            ))}
          </div>
        ) : error && total === 0 ? (
          <div
            role="alert"
            className="flex flex-col items-center gap-3 px-4 py-8 text-center"
          >
            <CircleAlertIcon className="size-6 text-destructive" />
            <p className="max-w-sm text-sm text-muted-foreground">
              {error.message}
            </p>
            <Button
              type="button"
              variant="outline"
              disabled={refreshing}
              onClick={onRefresh}
            >
              <RefreshCwIcon className={cn(refreshing && "animate-spin")} />
              Reintentar
            </Button>
          </div>
        ) : total === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
            <LayoutTemplateIcon className="size-6 text-muted-foreground" />
            <p className="text-sm font-medium">No hay plantillas aprobadas</p>
            <p className="max-w-sm text-sm text-muted-foreground">
              Crea las plantillas en Kapso o en WhatsApp Manager de Meta. Cuando
              Meta las apruebe, aparecerán aquí.
            </p>
          </div>
        ) : templates.length === 0 ? (
          <p className="px-3 py-8 text-center text-sm text-muted-foreground">
            No hay coincidencias.
          </p>
        ) : (
          <ul aria-label="Plantillas" className="flex flex-col">
            {templates.map((template) => {
              const blocked = template.unsupportedReason !== null;
              return (
                <li key={templateKey(template)}>
                  <button
                    type="button"
                    disabled={blocked}
                    onClick={() => onPick(template)}
                    className="flex w-full flex-col gap-1 rounded-lg px-3 py-2.5 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                  >
                    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span
                        className={cn(
                          "truncate font-mono text-[13px] font-medium",
                          blocked && "text-muted-foreground",
                        )}
                      >
                        {template.name}
                      </span>
                      <Badge variant="outline" className="h-5 px-2 text-[11px]">
                        {template.language}
                      </Badge>
                      <Badge
                        variant="secondary"
                        className="h-5 px-2 text-[11px]"
                      >
                        {categoryLabel(template.category)}
                      </Badge>
                    </span>
                    <span
                      className={cn(
                        "line-clamp-2 text-[13px] text-muted-foreground",
                        blocked && "opacity-70",
                      )}
                    >
                      {template.bodyText}
                    </span>
                    {blocked ? (
                      <span className="flex items-start gap-1.5 text-xs text-destructive">
                        <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                        {template.unsupportedReason}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}

function TemplateForm({
  thread,
  template,
  values,
  onChange,
  onBack,
  disabled,
  isMobile,
  onSubmit,
}: {
  thread: Thread;
  template: WhatsAppTemplate;
  values: string[];
  onChange: (values: string[]) => void;
  onBack: () => void;
  disabled: boolean;
  isMobile: boolean;
  onSubmit: () => void;
}) {
  const setValue = (index: number, value: string) =>
    onChange(values.map((current, i) => (i === index ? value : current)));
  const leadName = thread.name?.trim() || null;
  const pausedAlready = thread.paused && !thread.needsHuman;

  return (
    <form
      id={FORM_ID}
      className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="shrink-0 max-md:size-10"
          aria-label="Elegir otra plantilla"
          title="Elegir otra plantilla"
          disabled={disabled}
          onClick={onBack}
        >
          <ArrowLeftIcon />
        </Button>
        <span className="truncate font-mono text-[13px] font-medium">
          {template.name}
        </span>
        <Badge variant="outline" className="h-5 px-2 text-[11px]">
          {template.language}
        </Badge>
        <Badge variant="secondary" className="h-5 px-2 text-[11px]">
          {categoryLabel(template.category)}
        </Badge>
      </div>

      {template.variables.length > 0 ? (
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-sm font-medium">
            Completa las variables
          </legend>
          {template.variables.map((variable, index) => {
            const id = `template-var-${variable.key}`;
            return (
              <div key={variable.key} className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label htmlFor={id} className="font-mono text-xs">
                    {`{{${variable.key}}}`}
                  </Label>
                  {index === 0 && leadName ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      className="max-w-full text-primary"
                      disabled={disabled}
                      onClick={() => setValue(0, leadName)}
                    >
                      <span className="truncate">
                        Usar &quot;{leadName}&quot;
                      </span>
                    </Button>
                  ) : null}
                </div>
                <Input
                  id={id}
                  value={values[index] ?? ""}
                  onChange={(event) => setValue(index, event.target.value)}
                  placeholder={variable.example ?? "Escribe el valor"}
                  maxLength={MAX_VALUE_CHARS}
                  disabled={disabled}
                  autoFocus={!isMobile && index === 0}
                  autoComplete="off"
                />
              </div>
            );
          })}
        </fieldset>
      ) : (
        <p className="text-sm text-muted-foreground">
          Esta plantilla no tiene variables: se envía tal cual.
        </p>
      )}

      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium">Vista previa</span>
        <div className="rounded-2xl bg-muted/60 p-3 dark:bg-muted/40">
          <div className="ml-auto flex max-w-[90%] flex-col gap-1.5 rounded-[20px] rounded-tr-md bg-bubble px-4 py-2.5 text-sm leading-relaxed text-bubble-foreground">
            <span className="flex items-center gap-1.5 text-xs font-medium opacity-80 [&_svg]:size-3.5">
              <LayoutTemplateIcon />
              Plantilla
            </span>
            {template.headerText ? (
              <p className="font-semibold wrap-break-word whitespace-pre-wrap">
                {template.headerText}
              </p>
            ) : null}
            <p className="wrap-break-word whitespace-pre-wrap">
              {previewBody(template, values)}
            </p>
            {template.footerText ? (
              <p className="text-xs wrap-break-word whitespace-pre-wrap opacity-75">
                {template.footerText}
              </p>
            ) : null}
          </div>
        </div>
      </div>

      <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
        <InfoIcon className="mt-0.5 size-3.5 shrink-0" />
        <span>
          {pausedAlready
            ? "El asistente ya está pausado en esta conversación."
            : "Al enviar, el asistente se pausa en esta conversación."}{" "}
          Meta cobra cada plantilla según su categoría.
        </span>
      </p>
    </form>
  );
}
