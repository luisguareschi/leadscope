"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef } from "react";
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  ClockIcon,
  HandIcon,
  MessagesSquareIcon,
  SearchXIcon,
  SlidersHorizontalIcon,
  XIcon,
} from "lucide-react";
import { cn } from "cn";
import { Panel, StatusDot } from "@/components/panel";
import { LeadAvatar } from "@/components/threads/lead-avatar";
import { ThreadsSearch } from "@/components/threads/threads-search";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatRelative, formatWaiting } from "@/lib/format";
import {
  useMe,
  useSettings,
  useThreads,
  useThreadsSummary,
} from "@/lib/queries";
import {
  hasActiveThreadFilters,
  parseThreadUrlFilters,
  threadDetailHref,
  threadLeadSubtitle,
  threadLeadTitle,
  threadsIndexHref,
  updateThreadFilterParams,
  type ThreadUrlFilters,
} from "@/lib/thread-filters";
import {
  BOT_FILTERS,
  BOT_META,
  isBotFilter,
  stageFiltersFor,
  stageMetaOf,
} from "@/lib/thread-status";
import type {
  StageConfig,
  StageFilter,
  Thread,
  ThreadsSummary,
} from "@/lib/types";

function countFor(
  counts: ThreadsSummary | undefined,
  stage: StageFilter,
): number | undefined {
  if (!counts) return undefined;
  return stage === "all" ? counts.total : (counts.stages[stage] ?? 0);
}

export function ThreadListSidebarSkeleton() {
  return (
    <Panel className="flex min-h-0 flex-1 flex-col divide-y-0">
      <div className="flex flex-col gap-2 border-b border-border/70 px-2.5 pt-2.5 pb-2">
        <div className="flex items-center gap-1.5">
          <Skeleton className="size-8 rounded-md" />
          <Skeleton className="h-8.5 flex-1 rounded-full" />
          <Skeleton className="size-8 rounded-md" />
        </div>
        <div className="flex gap-1.5">
          <Skeleton className="h-7 flex-1 rounded-full" />
          <Skeleton className="h-7 w-28 rounded-full" />
        </div>
      </div>
      <div className="flex flex-col gap-1 p-1.5">
        {Array.from({ length: 8 }, (_, index) => (
          <div key={index} className="flex items-start gap-2.5 px-2.5 py-2.5">
            <Skeleton className="size-9.5 shrink-0 rounded-full" />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <div className="flex justify-between gap-2">
                <Skeleton className="h-3.5 w-28" />
                <Skeleton className="h-3 w-10" />
              </div>
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-20" />
            </div>
          </div>
        ))}
      </div>
    </Panel>
  );
}

function SidebarRow({
  thread,
  active,
  queue,
  href,
  stages,
}: {
  thread: Thread;
  active: boolean;
  queue: boolean;
  href: string;
  stages?: StageConfig[];
}) {
  const stageMeta = stageMetaOf(thread.stage, stages);
  const preview = thread.lastMessagePreview ?? threadLeadSubtitle(thread);

  return (
    <li>
      <Link
        href={href}
        scroll={false}
        data-thread-id={thread.id}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex items-start gap-2.5 rounded-lg px-2.5 py-2.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
          active
            ? "bg-accent text-accent-foreground [--avatar-ring:var(--accent)]"
            : "hover:bg-muted/70 [--avatar-ring:var(--card)] hover:[--avatar-ring:var(--muted)]",
        )}
      >
        <LeadAvatar thread={thread} className="mt-0.5 size-9.5" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-w-0 items-baseline justify-between gap-1.5">
            <span
              className={cn(
                "truncate text-[13.5px] leading-snug",
                active ? "font-semibold" : "font-medium",
              )}
            >
              {threadLeadTitle(thread)}
            </span>
            <span
              className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-muted-foreground tabular-nums"
              title={
                queue ? "Esperando desde que pasó a Por contactar" : undefined
              }
            >
              {queue ? <ClockIcon className="size-2.5" /> : null}
              {queue
                ? formatWaiting(thread.handedOffAt)
                : formatRelative(thread.lastMessageAt)}
            </span>
          </div>
          <p className="truncate text-xs leading-snug text-muted-foreground">
            {preview}
          </p>
          <div className="flex min-w-0 items-center gap-1.5 pt-0.5 text-[11px] text-muted-foreground">
            <StatusDot tone={stageMeta.tone} className="size-1.5" />
            <span className="truncate">{stageMeta.label}</span>
            {thread.botActivity === "needs_human" ? (
              <span
                title="Requiere atención de un asesor"
                className="shrink-0 font-medium text-primary"
              >
                · Asesor
              </span>
            ) : thread.botActivity === "paused" ? (
              <span className="shrink-0">· Pausado</span>
            ) : null}
            {thread.wroteAgain || thread.crm?.status === "failed" ? (
              <span className="ml-auto flex shrink-0 items-center gap-1">
                {thread.wroteAgain ? (
                  <span
                    title="El lead volvió a escribir"
                    className="rounded-full bg-primary/12 px-1.5 py-0.5 text-[10px] leading-none font-medium text-primary"
                  >
                    Nuevo
                  </span>
                ) : null}
                {thread.crm?.status === "failed" ? (
                  <span
                    title="Error al sincronizar con HubSpot"
                    className="inline-flex"
                  >
                    <StatusDot tone="error" className="size-1.5" />
                  </span>
                ) : null}
              </span>
            ) : null}
          </div>
        </div>
      </Link>
    </li>
  );
}

export function ThreadListSidebar({
  activeThreadId,
}: {
  activeThreadId: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const me = useMe();
  const settings = useSettings();
  const companyStages = settings.data?.config.stages;
  const stageFilters = stageFiltersFor(companyStages);
  const canBeAssigned = me.data ? !me.data.supportAccess : false;
  const filters = parseThreadUrlFilters(params, {
    companyStages,
    canBeAssigned,
  });
  const { stage, bot, mine, search } = filters;

  const summary = useThreadsSummary();
  const threads = useThreads({
    stage,
    bot,
    assignee: mine ? "me" : "all",
    search,
  });

  const setParams = (next: Partial<ThreadUrlFilters>) => {
    const query = updateThreadFilterParams(params, next, filters);
    router.replace(query ? `${pathname}?${query}` : pathname, {
      scroll: false,
    });
  };

  const rows = useMemo(
    () => threads.data?.pages.flatMap((page) => page.threads) ?? [],
    [threads.data?.pages],
  );
  const counts = summary.data;
  const waiting = counts?.bot.needs_human ?? 0;
  const filtered = hasActiveThreadFilters(filters);
  const hasSecondaryFilter = bot !== "all" || mine;
  const showSecondaryStrip = hasSecondaryFilter || waiting > 0;

  const listRef = useRef<HTMLDivElement>(null);
  const scrolledForId = useRef<string | null>(null);

  const isToContact = stage === "to_contact";
  const toContactCount = countFor(counts, "to_contact");
  const toContactAttention = (toContactCount ?? 0) > 0;
  const dropdownStage = isToContact ? "all" : stage;
  const dropdownLabel =
    stageFilters.find((filter) => filter.value === dropdownStage)?.label ??
    stageMetaOf(dropdownStage, companyStages).label;
  const dropdownCount = countFor(counts, dropdownStage);
  const dropdownTone =
    dropdownStage === "all"
      ? null
      : stageMetaOf(dropdownStage, companyStages).tone;

  useEffect(() => {
    if (scrolledForId.current === activeThreadId) return;
    const container = listRef.current;
    if (!container) return;
    const item = container.querySelector<HTMLElement>(
      `[data-thread-id="${CSS.escape(activeThreadId)}"]`,
    );
    if (!item) return;
    item.scrollIntoView({ block: "nearest" });
    scrolledForId.current = activeThreadId;
  }, [activeThreadId, rows]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        !event.altKey ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey
      ) {
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      if (
        event.target instanceof HTMLElement &&
        (event.target.isContentEditable ||
          Boolean(
            event.target.closest(
              'input, textarea, select, [role="textbox"], [role="combobox"]',
            ),
          ))
      ) {
        return;
      }
      if (
        document.querySelector(
          '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
        )
      ) {
        return;
      }
      const index = rows.findIndex((row) => row.id === activeThreadId);
      if (index === -1) return;
      const nextIndex = event.key === "ArrowDown" ? index + 1 : index - 1;
      const target = rows[nextIndex];
      if (!target) return;
      event.preventDefault();
      router.push(threadDetailHref(target.id, filters), { scroll: false });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeThreadId, filters, router, rows]);

  return (
    <Panel className="flex min-h-0 flex-1 flex-col divide-y-0">
      <div className="flex flex-col gap-2 border-b border-border/70 px-2.5 pt-2.5 pb-2">
        <div className="flex items-center gap-1.5">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Volver a la lista de conversaciones"
                  nativeButton={false}
                  render={<Link href={threadsIndexHref(filters)} />}
                />
              }
            >
              <ArrowLeftIcon />
            </TooltipTrigger>
            <TooltipContent side="bottom">Volver a la tabla</TooltipContent>
          </Tooltip>
          <ThreadsSearch
            search={search}
            onSearch={(next) => setParams({ search: next })}
            compact
            placeholder="Buscar..."
            className="min-w-0 flex-1"
          />
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant={hasSecondaryFilter ? "secondary" : "ghost"}
                  size="icon-sm"
                  className="relative shrink-0"
                  aria-label="Filtrar conversaciones"
                />
              }
            >
              <SlidersHorizontalIcon />
              {hasSecondaryFilter ? (
                <span
                  aria-hidden
                  className="absolute top-1 right-1 size-1.5 rounded-full bg-primary"
                />
              ) : null}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              {canBeAssigned ? (
                <>
                  <DropdownMenuCheckboxItem
                    checked={mine}
                    onCheckedChange={(checked) =>
                      setParams({ mine: Boolean(checked) })
                    }
                  >
                    Asignadas a mí
                    {counts?.mine ? (
                      <span className="ml-auto pl-3 text-xs text-muted-foreground tabular-nums">
                        {stage === "to_contact"
                          ? counts.mine.toContact
                          : counts.mine.all}
                      </span>
                    ) : null}
                  </DropdownMenuCheckboxItem>
                  <DropdownMenuSeparator />
                </>
              ) : null}
              <DropdownMenuGroup>
                <DropdownMenuLabel>Asistente</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={bot}
                  onValueChange={(value) => {
                    if (isBotFilter(value)) setParams({ bot: value });
                  }}
                >
                  {BOT_FILTERS.map((filter) => (
                    <DropdownMenuRadioItem
                      key={filter.value}
                      value={filter.value}
                    >
                      {filter.value === "all" ? "Todos" : filter.label}
                      {filter.value !== "all" && counts ? (
                        <span className="ml-auto pl-3 text-xs text-muted-foreground tabular-nums">
                          {counts.bot[filter.value]}
                        </span>
                      ) : null}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="flex items-center gap-1.5">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  size="xs"
                  variant={isToContact ? "outline" : "secondary"}
                  aria-label="Filtrar por etapa"
                  className={cn(
                    "h-7 min-w-0 flex-1 justify-start rounded-full px-2.5 text-xs",
                    !isToContact && "text-foreground hover:bg-secondary",
                  )}
                />
              }
            >
              {dropdownTone ? (
                <StatusDot tone={dropdownTone} className="size-1.5" />
              ) : null}
              <span className="truncate">{dropdownLabel}</span>
              {dropdownCount !== undefined ? (
                <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                  {dropdownCount}
                </span>
              ) : null}
              <ChevronDownIcon className="ml-auto size-3.5 shrink-0 text-muted-foreground" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-52">
              <DropdownMenuGroup>
                <DropdownMenuLabel>Etapa</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={stage}
                  onValueChange={(value) => setParams({ stage: value })}
                >
                  {stageFilters.map((filter) => {
                    const count = countFor(counts, filter.value);
                    const tone =
                      filter.value === "all"
                        ? null
                        : stageMetaOf(filter.value, companyStages).tone;
                    return (
                      <DropdownMenuRadioItem
                        key={filter.value}
                        value={filter.value}
                      >
                        {tone ? (
                          <StatusDot tone={tone} className="size-1.5" />
                        ) : null}
                        <span className="truncate">{filter.label}</span>
                        {count !== undefined ? (
                          <span className="ml-auto pl-3 text-xs text-muted-foreground tabular-nums">
                            {count}
                          </span>
                        ) : null}
                      </DropdownMenuRadioItem>
                    );
                  })}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>

          <Button
            aria-pressed={isToContact}
            size="xs"
            variant={isToContact ? "secondary" : "ghost"}
            className={cn(
              "h-7 shrink-0 rounded-full px-2.5 text-xs",
              isToContact
                ? "text-foreground hover:bg-secondary"
                : "text-muted-foreground",
            )}
            onClick={() =>
              setParams({ stage: isToContact ? "all" : "to_contact" })
            }
          >
            Por contactar
            {toContactCount !== undefined ? (
              <span
                className={cn(
                  "rounded-full px-1 text-[11px] tabular-nums",
                  toContactAttention
                    ? "bg-primary/12 font-medium text-primary"
                    : "text-muted-foreground",
                )}
              >
                {toContactCount}
              </span>
            ) : null}
          </Button>
        </div>

        {showSecondaryStrip ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {waiting > 0 && bot !== "needs_human" ? (
              <button
                type="button"
                onClick={() => setParams({ bot: "needs_human", stage: "all" })}
                className="inline-flex items-center gap-1 rounded-full bg-primary/12 px-2 py-0.5 text-[11px] font-medium text-primary transition-colors hover:bg-primary/18"
              >
                <HandIcon className="size-3" />
                {waiting === 1
                  ? "1 espera asesor"
                  : `${waiting} esperan asesor`}
              </button>
            ) : null}
            {mine ? (
              <button
                type="button"
                onClick={() => setParams({ mine: false })}
                className="inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:bg-secondary/80"
              >
                Asignadas a mí
                <XIcon className="size-3 text-muted-foreground" />
              </button>
            ) : null}
            {bot !== "all" ? (
              <button
                type="button"
                onClick={() => setParams({ bot: "all" })}
                className="inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:bg-secondary/80"
              >
                {BOT_META[bot].label}
                <XIcon className="size-3 text-muted-foreground" />
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <div
        ref={listRef}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5"
      >
        {threads.isError ? (
          <div className="p-2">
            <Alert variant="destructive">
              <AlertTitle>Error al cargar</AlertTitle>
              <AlertDescription>{threads.error.message}</AlertDescription>
            </Alert>
          </div>
        ) : threads.isPending ? (
          <div className="flex flex-col gap-1">
            {Array.from({ length: 8 }, (_, index) => (
              <div
                key={index}
                className="flex items-start gap-2.5 px-2.5 py-2.5"
              >
                <Skeleton className="size-9.5 shrink-0 rounded-full" />
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <div className="flex justify-between gap-2">
                    <Skeleton className="h-3.5 w-28" />
                    <Skeleton className="h-3 w-10" />
                  </div>
                  <Skeleton className="h-3 w-full" />
                  <Skeleton className="h-3 w-20" />
                </div>
              </div>
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
            <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground [&_svg]:size-4">
              {filtered ? <SearchXIcon /> : <MessagesSquareIcon />}
            </span>
            <p className="text-sm font-medium">
              {filtered ? "No hay resultados" : "Sin conversaciones"}
            </p>
            <p className="text-xs text-muted-foreground">
              {filtered
                ? "Prueba con otros filtros o términos."
                : "Aparecerán aquí cuando un lead escriba."}
            </p>
            {filtered ? (
              <Button
                variant="outline"
                size="xs"
                className="mt-1"
                onClick={() =>
                  setParams({
                    stage: "all",
                    bot: "all",
                    mine: false,
                    search: "",
                  })
                }
              >
                Limpiar filtros
              </Button>
            ) : null}
          </div>
        ) : (
          <>
            <ul className="flex flex-col gap-0.5">
              {rows.map((thread) => (
                <SidebarRow
                  key={thread.id}
                  thread={thread}
                  active={thread.id === activeThreadId}
                  queue={stage === "to_contact"}
                  href={threadDetailHref(thread.id, filters)}
                  stages={companyStages}
                />
              ))}
            </ul>
            {threads.hasNextPage ? (
              <div className="flex justify-center py-2">
                <Button
                  variant="link"
                  size="xs"
                  className="font-semibold"
                  onClick={() => threads.fetchNextPage()}
                  disabled={threads.isFetchingNextPage}
                >
                  {threads.isFetchingNextPage ? <Spinner /> : null}
                  Ver más conversaciones
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </Panel>
  );
}
