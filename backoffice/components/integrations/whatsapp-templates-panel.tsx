"use client";

import { Fragment, useMemo, useState, type ReactNode } from "react";
import {
  CircleAlertIcon,
  ExternalLinkIcon,
  LayoutTemplateIcon,
  RefreshCwIcon,
  SearchIcon,
} from "lucide-react";
import { Panel, StatusPill } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api";
import { useWhatsappTemplates } from "@/lib/queries";
import type { WhatsAppTemplate } from "@/lib/types";
import { cn } from "@/lib/utils";
import { renderWhatsapp } from "@/lib/whatsapp-format";
import {
  templateCategoryLabel,
  templateKey,
  templateStatusMeta,
} from "@/lib/whatsapp-templates";

const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;
const EMPTY_TEMPLATES: WhatsAppTemplate[] = [];

function highlightPlaceholders(text: string): ReactNode {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(PLACEHOLDER)) {
    const start = match.index ?? 0;
    if (start > last) {
      parts.push(
        <Fragment key={`t${last}`}>
          {renderWhatsapp(text.slice(last, start))}
        </Fragment>,
      );
    }
    parts.push(
      <mark
        key={`v${start}`}
        className="rounded bg-primary/12 px-1 font-mono text-[0.85em] text-primary"
      >
        {match[0]}
      </mark>,
    );
    last = start + match[0].length;
  }
  if (last < text.length) {
    parts.push(
      <Fragment key={`t${last}`}>{renderWhatsapp(text.slice(last))}</Fragment>,
    );
  }
  return parts;
}

function TemplateRow({ template }: { template: WhatsAppTemplate }) {
  const status = templateStatusMeta(template.status);
  const count = template.variables.length;
  const blocked =
    (template.status === "APPROVED" || template.status === "PENDING") &&
    template.unsupportedReason !== null;

  return (
    <div className="flex flex-col gap-2 px-5 py-4">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="min-w-0 font-mono text-[13px] font-medium break-all">
          {template.name}
        </span>
        <Badge variant="outline" className="h-5 px-2 text-[11px]">
          {template.language}
        </Badge>
        <Badge variant="secondary" className="h-5 px-2 text-[11px]">
          {templateCategoryLabel(template.category)}
        </Badge>
        {count > 0 ? (
          <Badge variant="outline" className="h-5 px-2 text-[11px] font-normal">
            {count} {count === 1 ? "variable" : "variables"}
          </Badge>
        ) : null}
        <StatusPill tone={status.tone} className="ml-auto">
          {status.label}
        </StatusPill>
      </div>
      <div className="flex flex-col gap-1 rounded-xl bg-muted/50 px-3.5 py-2.5 text-[13px] leading-relaxed dark:bg-muted/30">
        {template.headerText ? (
          <p className="font-semibold wrap-break-word whitespace-pre-wrap">
            {template.headerText}
          </p>
        ) : null}
        <p className="wrap-break-word whitespace-pre-wrap text-foreground/90">
          {highlightPlaceholders(template.bodyText)}
        </p>
        {template.footerText ? (
          <p className="text-xs wrap-break-word whitespace-pre-wrap text-muted-foreground">
            {template.footerText}
          </p>
        ) : null}
      </div>
      {blocked ? (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />
          <span>{template.unsupportedReason}</span>
        </p>
      ) : null}
    </div>
  );
}

/**
 * Configuración → Integraciones → WhatsApp (Kapso): read-only list of the number's Meta templates
 * across every status so admins can verify approval and see why any template cannot be sent.
 */
export function WhatsappTemplatesPanel() {
  const query = useWhatsappTemplates(true, { includeAll: true });
  const [search, setSearch] = useState("");
  const all = query.data?.templates ?? EMPTY_TEMPLATES;
  const normalized = search.trim().toLocaleLowerCase("es");
  const visible = useMemo(
    () =>
      all.filter(
        (template) =>
          !normalized ||
          template.name.toLocaleLowerCase("es").includes(normalized) ||
          template.bodyText.toLocaleLowerCase("es").includes(normalized),
      ),
    [all, normalized],
  );
  const notConfigured =
    query.error instanceof ApiError &&
    query.error.code === "whatsapp_not_configured";

  return (
    <Panel
      title="Plantillas de WhatsApp"
      description="Plantillas leídas desde Kapso para este número. Las aprobadas se pueden enviar cuando cierra la ventana de 24 horas."
      actions={
        <>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCwIcon className={cn(query.isFetching && "animate-spin")} />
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
        </>
      }
    >
      {query.isPending ? (
        <div className="flex flex-col gap-3 px-5 py-4" aria-busy>
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} className="h-20 w-full rounded-xl" />
          ))}
        </div>
      ) : notConfigured ? (
        <p className="px-5 py-4 text-sm text-muted-foreground">
          Guarda arriba el Phone number ID y la clave de API de Kapso para ver
          las plantillas de este número.
        </p>
      ) : query.error && all.length === 0 ? (
        <div
          role="alert"
          className="flex flex-col items-start gap-3 px-5 py-4 text-sm"
        >
          <p className="flex items-start gap-2 text-destructive">
            <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
            <span>{query.error.message}</span>
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCwIcon className={cn(query.isFetching && "animate-spin")} />
            Reintentar
          </Button>
        </div>
      ) : all.length === 0 ? (
        <div className="flex flex-col items-start gap-1.5 px-5 py-5 text-sm">
          <p className="flex items-center gap-2 font-medium">
            <LayoutTemplateIcon className="size-4 text-muted-foreground" />
            No hay plantillas en esta cuenta
          </p>
          <p className="text-muted-foreground">
            Crea tus plantillas en Kapso o en WhatsApp Manager de Meta. Cuando
            Meta las apruebe, podrás enviarlas desde el panel.
          </p>
        </div>
      ) : (
        <>
          {query.error ? (
            <div
              role="alert"
              className="flex items-center gap-2 bg-destructive/10 px-5 py-2.5 text-xs text-destructive"
            >
              <CircleAlertIcon className="size-3.5 shrink-0" />
              <span>{query.error.message}</span>
            </div>
          ) : null}
          {all.length > 4 || search.length > 0 ? (
            <div className="px-5 py-3">
              <InputGroup className="max-w-sm">
                <InputGroupAddon>
                  <SearchIcon />
                </InputGroupAddon>
                <InputGroupInput
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Buscar por nombre o texto"
                  aria-label="Buscar plantilla"
                />
              </InputGroup>
            </div>
          ) : null}
          {visible.length === 0 ? (
            <p className="px-5 py-6 text-center text-sm text-muted-foreground">
              No hay coincidencias.
            </p>
          ) : (
            visible.map((template) => (
              <TemplateRow key={templateKey(template)} template={template} />
            ))
          )}
        </>
      )}
    </Panel>
  );
}
