"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useRef } from "react";
import {
  ArrowLeftIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  XIcon,
} from "lucide-react";
import { cn } from "cn";
import { Panel, StatusDot, StatusPill, type Tone } from "@/components/panel";
import { ChatTranscript } from "@/components/threads/chat-transcript";
import { LeadAvatar } from "@/components/threads/lead-avatar";
import { LeadDetails } from "@/components/threads/lead-details";
import { MessageComposer } from "@/components/threads/message-composer";
import {
  BotBadge,
  StageBadge,
  WroteAgainBadge,
} from "@/components/threads/status-badge";
import { ThreadActions } from "@/components/threads/thread-actions";
import { revealNote } from "@/components/threads/thread-note";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useLeadPane, type MobileView } from "@/hooks/use-lead-pane";
import { ApiError } from "@/lib/api";
import {
  formatDayLabel,
  formatLeadContact,
  formatPhone,
  formatTime,
  formatUsername,
} from "@/lib/format";
import { useMe, useSettings, useThread } from "@/lib/queries";
import { parseThreadUrlFilters, threadsIndexHref } from "@/lib/thread-filters";
import type { Thread } from "@/lib/types";

function windowClosed(closesAt: Thread["replyWindowClosesAt"]): boolean {
  return !closesAt || new Date(closesAt) <= new Date();
}

function ReplyWindow({
  closesAt,
}: {
  closesAt: Thread["replyWindowClosesAt"];
}) {
  const closed = windowClosed(closesAt);
  let label = "Ventana de 24 h cerrada";
  if (!closed && closesAt) {
    const day = formatDayLabel(closesAt);
    const when = day === "Hoy" ? "hoy" : day === "Ayer" ? "ayer" : "mañana";
    label = `Puede responder hasta ${when} ${formatTime(closesAt)}`;
  }
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex" />}>
        <StatusPill tone={closed ? "muted" : "ok"}>{label}</StatusPill>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">
        WhatsApp permite responder durante 24 horas desde el último mensaje del
        lead.
      </TooltipContent>
    </Tooltip>
  );
}

function headerSubtitle(thread: Thread): string {
  const parts: string[] = [];
  if (thread.phone) {
    parts.push(formatPhone(thread.phone));
    if (thread.username) parts.push(formatUsername(thread.username));
  } else if (thread.name && thread.username) {
    parts.push(formatUsername(thread.username), "Sin teléfono");
  } else {
    parts.push("Sin teléfono");
    if (thread.username || thread.bsuid) parts.push("Usuario de WhatsApp");
  }
  if (thread.source === "form") parts.push("Formulario");
  return parts.join(" · ");
}

/** The Lead tab's and button's dot: the panel has something to act on. */
function attentionTone(thread: Thread | undefined): Tone | null {
  if (!thread) return null;
  if (thread.crm?.status === "failed") return "error";
  if (thread.needsHuman) return "warning";
  return null;
}

function ThreadView() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const query = useThread(id);
  const me = useMe();
  const settings = useSettings();
  const containerRef = useRef<HTMLDivElement>(null);
  const {
    mode,
    mobileView,
    setMobileView,
    isLeadVisible,
    toggleLead,
    openLead,
    closeSheet,
  } = useLeadPane(containerRef);

  const canBeAssigned = me.data ? !me.data.supportAccess : false;
  const filters = parseThreadUrlFilters(params, {
    companyStages: settings.data?.config.stages,
    canBeAssigned,
  });
  const backHref = threadsIndexHref(filters);

  // Below lg this page hides the site header, and with it the company-wide pause button.
  const companyPaused = me.data?.company?.assistantPaused === true;

  const mobileBack = (
    <Button
      variant="ghost"
      size="icon-sm"
      className="max-lg:-ml-1.5 max-lg:size-10"
      aria-label="Volver a Conversaciones"
      nativeButton={false}
      render={<Link href={backHref} />}
    >
      <ArrowLeftIcon />
    </Button>
  );

  if (query.isError) {
    const missing =
      query.error instanceof ApiError && query.error.status === 404;
    return (
      <div className="flex flex-col gap-4 px-4 max-lg:px-3 max-lg:pt-[max(0.5rem,var(--header-safe-top))] lg:px-0">
        <div className="lg:hidden">{mobileBack}</div>
        <Alert variant={missing ? "default" : "destructive"}>
          <AlertTitle>
            {missing
              ? "Esta conversación no existe"
              : "No se pudo cargar la conversación"}
          </AlertTitle>
          <AlertDescription>
            {missing ? "Puede que la hayan eliminado." : query.error.message}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  const data = query.data;
  const thread = data?.thread;
  const attention = attentionTone(thread);

  const leadPanelCloseButton = (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
            aria-label="Ocultar panel del lead"
            onClick={mode === "sheet" ? closeSheet : toggleLead}
          />
        }
      >
        {mode === "sheet" ? <XIcon /> : <PanelRightCloseIcon />}
      </TooltipTrigger>
      <TooltipContent side="bottom">Ocultar panel del lead</TooltipContent>
    </Tooltip>
  );

  const renderLeadContent = (options: {
    className?: string;
    headerClassName?: string;
    showClose?: boolean;
  }) =>
    thread && data ? (
      <LeadDetails
        thread={thread}
        fields={data.fields}
        notes={data.notes}
        className={options.className}
        headerClassName={options.headerClassName}
        headerActions={options.showClose ? leadPanelCloseButton : undefined}
      />
    ) : (
      <Skeleton className={cn("h-full w-full rounded-xl", options.className)} />
    );

  return (
    // Fills the panel's scroll area exactly: each column scrolls inside itself, never the page.
    // Below lg there is no site header above, so this page clears the notch itself.
    <div
      ref={containerRef}
      className="@container/content flex min-h-0 flex-1 flex-col gap-2.5 pt-[max(0.5rem,var(--header-safe-top))] lg:gap-0 lg:pt-0"
    >
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1.5 px-3 lg:hidden">
        {mobileBack}
        {thread ? (
          <>
            <LeadAvatar
              thread={thread}
              className="size-10 [--avatar-ring:var(--background)] max-sm:hidden"
            />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h2 className="truncate font-heading text-lg leading-tight font-semibold tracking-tight">
                  {thread.name ?? formatLeadContact(thread)}
                </h2>
              </div>
              <p className="truncate text-[13px] text-muted-foreground tabular-nums">
                {headerSubtitle(thread)}
              </p>
            </div>
            <ThreadActions thread={thread} returnHref={backHref} />
            <div className="flex w-full flex-wrap items-center gap-1.5">
              {companyPaused ? (
                <StatusPill
                  tone="error"
                  className="bg-destructive/10 text-destructive"
                >
                  Asistente pausado en la empresa
                </StatusPill>
              ) : null}
              <StageBadge stage={thread.stage} />
              <BotBadge activity={thread.botActivity} />
              <WroteAgainBadge thread={thread} />
            </div>
          </>
        ) : (
          <div className="flex flex-1 items-center gap-3">
            <Skeleton className="size-10 rounded-full" />
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-5 w-48" />
              <Skeleton className="h-3.5 w-32" />
            </div>
          </div>
        )}
      </header>

      <Tabs
        value={mobileView}
        onValueChange={(value) => setMobileView(value as MobileView)}
        className="px-3 lg:hidden"
      >
        <TabsList className="w-full">
          <TabsTrigger value="chat">Conversación</TabsTrigger>
          <TabsTrigger value="lead">
            Lead
            {attention ? (
              <StatusDot
                tone={attention}
                aria-label="Requiere atención"
                className="size-1.5"
              />
            ) : null}
          </TabsTrigger>
        </TabsList>
      </Tabs>

      <div className="flex min-h-0 flex-1 gap-3">
        <Panel
          className={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col max-lg:rounded-none max-lg:border-t max-lg:border-border/70 max-lg:ring-0",
            mobileView !== "chat" && "max-lg:hidden",
          )}
        >
          <div className="hidden flex-col gap-2 px-4 py-3 lg:flex">
            {thread ? (
              <>
                <div className="flex min-w-0 items-center gap-3">
                  <LeadAvatar thread={thread} className="size-9.5" />
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <h2 className="truncate font-heading text-[15px] leading-tight font-semibold tracking-tight">
                      {thread.name ?? formatLeadContact(thread)}
                    </h2>
                    <p className="truncate text-xs text-muted-foreground tabular-nums">
                      {headerSubtitle(thread)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <ThreadActions thread={thread} returnHref={backHref} />
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            variant={
                              isLeadVisible && mode === "docked"
                                ? "secondary"
                                : "outline"
                            }
                            size="sm"
                            aria-expanded={isLeadVisible}
                            aria-label={
                              isLeadVisible
                                ? "Ocultar panel del lead"
                                : "Mostrar panel del lead"
                            }
                            onClick={toggleLead}
                          />
                        }
                      >
                        {isLeadVisible ? (
                          <PanelRightCloseIcon />
                        ) : (
                          <PanelRightOpenIcon />
                        )}
                        Lead
                        {attention && !isLeadVisible ? (
                          <StatusDot
                            tone={attention}
                            aria-label="Requiere atención"
                            className="size-1.5"
                          />
                        ) : null}
                      </TooltipTrigger>
                      <TooltipContent side="bottom">
                        {isLeadVisible
                          ? "Ocultar panel del lead"
                          : "Mostrar panel del lead"}
                      </TooltipContent>
                    </Tooltip>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <StageBadge stage={thread.stage} />
                  <BotBadge activity={thread.botActivity} />
                  <WroteAgainBadge thread={thread} />
                  <div className="ml-auto">
                    <ReplyWindow closesAt={thread.replyWindowClosesAt} />
                  </div>
                </div>
              </>
            ) : (
              <div className="flex items-center gap-3 py-0.5">
                <Skeleton className="size-9.5 rounded-full" />
                <div className="flex flex-col gap-1.5">
                  <Skeleton className="h-4 w-44" />
                  <Skeleton className="h-3 w-32" />
                </div>
              </div>
            )}
          </div>

          <div
            data-chat-scroll
            className="min-h-0 flex-1 overflow-y-auto bg-muted/70 dark:bg-black/25"
          >
            {data ? (
              <ChatTranscript
                threadId={data.thread.id}
                messages={data.messages}
                notes={data.notes}
                onNoteOpen={(noteId) => {
                  openLead();
                  revealNote(noteId);
                }}
              />
            ) : (
              <div className="flex flex-col gap-3 p-5">
                <Skeleton className="h-12 w-2/3 rounded-[20px]" />
                <Skeleton className="ml-auto h-16 w-2/3 rounded-[20px]" />
                <Skeleton className="h-10 w-1/2 rounded-[20px]" />
              </div>
            )}
          </div>
          {thread ? <MessageComposer key={thread.id} thread={thread} /> : null}
        </Panel>

        {mode === "docked" && isLeadVisible
          ? renderLeadContent({
              className: "w-80 shrink-0 max-lg:hidden 2xl:w-88",
              headerClassName: "px-4 py-3",
              showClose: true,
            })
          : null}

        {mode === "tabs"
          ? renderLeadContent({
              className: cn(
                "flex-1 max-lg:mx-3 max-lg:mb-[max(1rem,var(--safe-bottom))] lg:hidden",
                mobileView !== "lead" && "max-lg:hidden",
              ),
              headerClassName: "max-lg:hidden",
            })
          : null}
      </div>

      {mode === "sheet" ? (
        <Sheet
          open={isLeadVisible}
          onOpenChange={(open) => {
            if (!open) closeSheet();
          }}
        >
          <SheetContent
            side="right"
            showCloseButton={false}
            className="w-full max-w-sm gap-0 p-0"
          >
            <SheetTitle className="sr-only">Lead</SheetTitle>
            {renderLeadContent({
              className: "h-full rounded-none ring-0",
              headerClassName: "flex px-4 py-3",
              showClose: true,
            })}
          </SheetContent>
        </Sheet>
      ) : null}
    </div>
  );
}

export default function ThreadPage() {
  return (
    <Suspense fallback={null}>
      <ThreadView />
    </Suspense>
  );
}
