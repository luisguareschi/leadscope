"use client";

import Link from "next/link";
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  CircleAlertIcon,
  ClockIcon,
  HandIcon,
  SlidersHorizontalIcon,
  XIcon,
} from "lucide-react";
import { cn } from "cn";
import { StatusDot } from "@/components/panel";
import { LeadAvatar } from "@/components/threads/lead-avatar";
import {
  ThreadsSearch,
  type ThreadsSearchSize,
} from "@/components/threads/threads-search";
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
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatRelative, formatWaiting } from "@/lib/format";
import {
  threadLeadSubtitle,
  threadLeadTitle,
  type ThreadUrlFilters,
} from "@/lib/thread-filters";
import {
  BOT_FILTERS,
  BOT_META,
  isBotFilter,
  operatorName,
  stageMetaOf,
} from "@/lib/thread-status";
import type {
  StageConfig,
  StageFilter,
  Thread,
  ThreadsSummary,
} from "@/lib/types";

export type CompactThreadListVariant = "sidebar" | "mobile";

type VariantStyle = {
  filterBar: string;
  filterRowGap: string;
  searchSize: ThreadsSearchSize;
  filterButton: string;
  filterButtonDot: string;
  pillButtonSize: "xs" | "sm";
  pillTrigger: string;
  pillCount: string;
  toContactBadge: string;
  chevron: string;
  chip: string;
  chipIcon: string;
  rowLink: string;
  rowInactive: string;
  rowActive?: string;
  linkScroll: boolean;
  showAssignee: boolean;
  avatar: string;
  title: string;
  time: string;
  timeIcon: string;
  preview: string;
  meta: string;
  newBadge: string;
  skeletonRow: string;
  skeletonTitle: string;
  skeletonTime: string;
  skeletonPreview: string;
  skeletonMeta: string;
};

const VARIANT_STYLES: Record<CompactThreadListVariant, VariantStyle> = {
  sidebar: {
    filterBar: "gap-2 px-2.5 pt-2.5 pb-2",
    filterRowGap: "gap-1.5",
    searchSize: "compact",
    filterButton: "size-8",
    filterButtonDot: "top-1 right-1",
    pillButtonSize: "xs",
    pillTrigger: "h-7 px-2.5 text-xs",
    pillCount: "text-[11px]",
    toContactBadge: "px-1 text-[11px]",
    chevron: "size-3.5",
    chip: "px-2 py-0.5 text-[11px]",
    chipIcon: "size-3",
    rowLink:
      "gap-2.5 rounded-lg px-2.5 py-2.5 focus-visible:ring-2 focus-visible:ring-ring",
    rowInactive:
      "hover:bg-muted/70 [--avatar-ring:var(--card)] hover:[--avatar-ring:var(--muted)]",
    rowActive: "bg-accent text-accent-foreground [--avatar-ring:var(--accent)]",
    linkScroll: false,
    showAssignee: false,
    avatar: "size-9.5",
    title: "text-[13.5px]",
    time: "text-[11px]",
    timeIcon: "size-2.5",
    preview: "text-xs",
    meta: "text-[11px]",
    newBadge: "text-[10px]",
    skeletonRow: "gap-2.5 px-2.5 py-2.5",
    skeletonTitle: "h-3.5 w-28",
    skeletonTime: "h-3 w-10",
    skeletonPreview: "h-3 w-full",
    skeletonMeta: "h-3 w-20",
  },
  mobile: {
    filterBar: "gap-2.5 px-4 pt-3 pb-2.5",
    filterRowGap: "gap-2",
    searchSize: "mobile",
    filterButton: "size-9.5",
    filterButtonDot: "top-1.5 right-1.5",
    pillButtonSize: "sm",
    pillTrigger: "h-8.5 px-3 text-[13px]",
    pillCount: "text-xs",
    toContactBadge: "px-1.5 text-xs",
    chevron: "size-4",
    chip: "min-h-8 px-3 py-1.5 text-xs",
    chipIcon: "size-3.5",
    rowLink:
      "gap-3 px-4 py-3 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
    rowInactive:
      "[--avatar-ring:var(--card)] hover:bg-muted/70 hover:[--avatar-ring:var(--muted)] active:bg-accent active:[--avatar-ring:var(--accent)]",
    linkScroll: true,
    showAssignee: true,
    avatar: "size-10",
    title: "text-sm",
    time: "text-xs",
    timeIcon: "size-3",
    preview: "text-[13px]",
    meta: "text-xs",
    newBadge: "text-[11px]",
    skeletonRow: "gap-3 px-4 py-3",
    skeletonTitle: "h-4 w-32",
    skeletonTime: "h-3 w-12",
    skeletonPreview: "h-3.5 w-full",
    skeletonMeta: "h-3 w-24",
  },
};

export function countForStage(
  counts: ThreadsSummary | undefined,
  stage: StageFilter,
): number | undefined {
  if (!counts) return undefined;
  return stage === "all" ? counts.total : (counts.stages[stage] ?? 0);
}

export function countSecondaryFilters(
  filters: Pick<ThreadUrlFilters, "bot" | "mine">,
): number {
  return (filters.mine ? 1 : 0) + (filters.bot !== "all" ? 1 : 0);
}

export function ThreadSecondaryFilterMenu({
  filters,
  onChangeFilters,
  counts,
  canBeAssigned,
  trigger,
}: {
  filters: Pick<ThreadUrlFilters, "stage" | "bot" | "mine">;
  onChangeFilters: (next: Partial<ThreadUrlFilters>) => void;
  counts: ThreadsSummary | undefined;
  canBeAssigned: boolean;
  trigger:
    | { kind: "label" }
    | { kind: "icon"; buttonClassName: string; dotClassName: string };
}) {
  const activeCount = countSecondaryFilters(filters);
  const hasSecondaryFilter = activeCount > 0;

  return (
    <DropdownMenu>
      {trigger.kind === "label" ? (
        <DropdownMenuTrigger
          render={
            <Button
              size="sm"
              variant={hasSecondaryFilter ? "secondary" : "ghost"}
              className={cn(
                "shrink-0",
                hasSecondaryFilter
                  ? "text-foreground hover:bg-secondary"
                  : "text-muted-foreground",
              )}
              aria-label={
                activeCount > 0
                  ? `Filtrar conversaciones (${activeCount} ${activeCount === 1 ? "filtro activo" : "filtros activos"})`
                  : "Filtrar conversaciones"
              }
            />
          }
        >
          <SlidersHorizontalIcon data-icon="inline-start" />
          <span>Filtros</span>
          {activeCount > 0 ? (
            <span
              aria-hidden
              className="rounded-full bg-primary/12 px-1.5 text-xs font-medium text-primary tabular-nums"
            >
              {activeCount}
            </span>
          ) : null}
        </DropdownMenuTrigger>
      ) : (
        <DropdownMenuTrigger
          render={
            <Button
              variant={hasSecondaryFilter ? "secondary" : "ghost"}
              size="icon-sm"
              className={cn("relative shrink-0", trigger.buttonClassName)}
              aria-label="Filtrar conversaciones"
            />
          }
        >
          <SlidersHorizontalIcon />
          {hasSecondaryFilter ? (
            <span
              aria-hidden
              className={cn(
                "absolute size-1.5 rounded-full bg-primary",
                trigger.dotClassName,
              )}
            />
          ) : null}
        </DropdownMenuTrigger>
      )}
      <DropdownMenuContent align="end" className="min-w-52">
        {canBeAssigned ? (
          <>
            <DropdownMenuCheckboxItem
              checked={filters.mine}
              onCheckedChange={(checked) =>
                onChangeFilters({ mine: Boolean(checked) })
              }
            >
              Asignadas a mí
              {counts?.mine ? (
                <span className="ml-auto pl-3 text-xs text-muted-foreground tabular-nums">
                  {filters.stage === "to_contact"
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
            value={filters.bot}
            onValueChange={(value) => {
              if (isBotFilter(value)) onChangeFilters({ bot: value });
            }}
          >
            {BOT_FILTERS.map((filter) => (
              <DropdownMenuRadioItem key={filter.value} value={filter.value}>
                {filter.value !== "all" ? (
                  <StatusDot
                    tone={BOT_META[filter.value].tone}
                    className="size-1.5"
                  />
                ) : null}
                <span className="truncate">{filter.label}</span>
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
  );
}

export function SecondaryFilterChips({
  filters,
  onChangeFilters,
  chipClassName,
  iconClassName,
}: {
  filters: Pick<ThreadUrlFilters, "bot" | "mine">;
  onChangeFilters: (next: Partial<ThreadUrlFilters>) => void;
  chipClassName: string;
  iconClassName: string;
}) {
  return (
    <>
      {filters.mine ? (
        <button
          type="button"
          aria-label="Quitar filtro: Asignadas a mí"
          onClick={() => onChangeFilters({ mine: false })}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full bg-secondary font-medium text-foreground transition-colors outline-none hover:bg-secondary/80 focus-visible:ring-2 focus-visible:ring-ring",
            chipClassName,
          )}
        >
          Asignadas a mí
          <XIcon className={cn("text-muted-foreground", iconClassName)} />
        </button>
      ) : null}
      {filters.bot !== "all" ? (
        <button
          type="button"
          aria-label={`Quitar filtro: ${BOT_META[filters.bot].label}`}
          onClick={() => onChangeFilters({ bot: "all" })}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full bg-secondary font-medium text-foreground transition-colors outline-none hover:bg-secondary/80 focus-visible:ring-2 focus-visible:ring-ring",
            chipClassName,
          )}
        >
          <StatusDot tone={BOT_META[filters.bot].tone} className="size-1.5" />
          {BOT_META[filters.bot].label}
          <XIcon className={cn("text-muted-foreground", iconClassName)} />
        </button>
      ) : null}
    </>
  );
}

export function CompactThreadFilterBar({
  variant,
  filters,
  onChangeFilters,
  stageFilters,
  companyStages,
  counts,
  canBeAssigned,
  backHref,
  className,
}: {
  variant: CompactThreadListVariant;
  filters: ThreadUrlFilters;
  onChangeFilters: (next: Partial<ThreadUrlFilters>) => void;
  stageFilters: Array<{ value: StageFilter; label: string }>;
  companyStages?: StageConfig[];
  counts: ThreadsSummary | undefined;
  canBeAssigned: boolean;
  backHref?: string;
  className?: string;
}) {
  const styles = VARIANT_STYLES[variant];
  const { stage, bot, search } = filters;

  const waiting = counts?.bot.needs_human ?? 0;
  const hasSecondaryFilter = countSecondaryFilters(filters) > 0;
  const showSecondaryStrip = hasSecondaryFilter || waiting > 0;

  const isToContact = stage === "to_contact";
  const toContactCount = countForStage(counts, "to_contact");
  const toContactAttention = (toContactCount ?? 0) > 0;
  const dropdownStage = isToContact ? "all" : stage;
  const dropdownLabel =
    stageFilters.find((filter) => filter.value === dropdownStage)?.label ??
    stageMetaOf(dropdownStage, companyStages).label;
  const dropdownCount = countForStage(counts, dropdownStage);
  const dropdownTone =
    dropdownStage === "all"
      ? null
      : stageMetaOf(dropdownStage, companyStages).tone;

  return (
    <div
      className={cn(
        "flex flex-col border-b border-border/70",
        styles.filterBar,
        className,
      )}
    >
      <div className={cn("flex items-center", styles.filterRowGap)}>
        {backHref ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Volver a la lista de conversaciones"
                  nativeButton={false}
                  render={<Link href={backHref} />}
                />
              }
            >
              <ArrowLeftIcon />
            </TooltipTrigger>
            <TooltipContent side="bottom">Volver a la tabla</TooltipContent>
          </Tooltip>
        ) : null}

        <ThreadsSearch
          search={search}
          onSearch={(next) => onChangeFilters({ search: next })}
          size={styles.searchSize}
          placeholder="Buscar..."
          className="min-w-0 flex-1"
        />

        <ThreadSecondaryFilterMenu
          filters={filters}
          onChangeFilters={onChangeFilters}
          counts={counts}
          canBeAssigned={canBeAssigned}
          trigger={{
            kind: "icon",
            buttonClassName: styles.filterButton,
            dotClassName: styles.filterButtonDot,
          }}
        />
      </div>

      <div className={cn("flex items-center", styles.filterRowGap)}>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                size={styles.pillButtonSize}
                variant={isToContact ? "outline" : "secondary"}
                aria-label={`Filtrar por etapa: ${dropdownLabel}${dropdownCount !== undefined ? `, ${dropdownCount}` : ""}`}
                className={cn(
                  "min-w-0 flex-1 justify-start rounded-full",
                  styles.pillTrigger,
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
              <span
                className={cn(
                  "shrink-0 text-muted-foreground tabular-nums",
                  styles.pillCount,
                )}
              >
                {dropdownCount}
              </span>
            ) : null}
            <ChevronDownIcon
              className={cn(
                "ml-auto shrink-0 text-muted-foreground",
                styles.chevron,
              )}
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-52">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Etapa</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={stage}
                onValueChange={(value) => onChangeFilters({ stage: value })}
              >
                {stageFilters.map((filter) => {
                  const count = countForStage(counts, filter.value);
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
          size={styles.pillButtonSize}
          variant={isToContact ? "secondary" : "ghost"}
          className={cn(
            "shrink-0 rounded-full",
            styles.pillTrigger,
            isToContact
              ? "text-foreground hover:bg-secondary"
              : "text-muted-foreground",
          )}
          onClick={() =>
            onChangeFilters({ stage: isToContact ? "all" : "to_contact" })
          }
        >
          Por contactar
          {toContactCount !== undefined ? (
            <span
              className={cn(
                "rounded-full tabular-nums",
                styles.toContactBadge,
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
              onClick={() =>
                onChangeFilters({ bot: "needs_human", stage: "all" })
              }
              className={cn(
                "inline-flex items-center gap-1 rounded-full bg-primary/12 font-medium text-primary transition-colors outline-none hover:bg-primary/18 focus-visible:ring-2 focus-visible:ring-ring",
                styles.chip,
              )}
            >
              <HandIcon className={styles.chipIcon} />
              {waiting === 1 ? "1 espera asesor" : `${waiting} esperan asesor`}
            </button>
          ) : null}
          <SecondaryFilterChips
            filters={filters}
            onChangeFilters={onChangeFilters}
            chipClassName={styles.chip}
            iconClassName={styles.chipIcon}
          />
        </div>
      ) : null}
    </div>
  );
}

export function CompactThreadRow({
  thread,
  href,
  queue,
  stages,
  myEmail,
  active = false,
  variant,
}: {
  thread: Thread;
  href: string;
  queue: boolean;
  stages?: StageConfig[];
  myEmail?: string | null;
  active?: boolean;
  variant: CompactThreadListVariant;
}) {
  const styles = VARIANT_STYLES[variant];
  const isActive = active && Boolean(styles.rowActive);
  const stageMeta = stageMetaOf(thread.stage, stages);
  const preview = thread.lastMessagePreview ?? threadLeadSubtitle(thread);
  const assignee = styles.showAssignee ? thread.assignee : null;
  const assigneeLabel = assignee
    ? myEmail && assignee.email === myEmail
      ? "Tú"
      : operatorName(assignee.email)
    : null;

  return (
    <li>
      <Link
        href={href}
        scroll={styles.linkScroll}
        data-thread-id={thread.id}
        aria-current={isActive ? "page" : undefined}
        className={cn(
          "flex items-start transition-colors outline-none",
          styles.rowLink,
          isActive ? styles.rowActive : styles.rowInactive,
        )}
      >
        <LeadAvatar thread={thread} className={cn("mt-0.5", styles.avatar)} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-w-0 items-baseline justify-between gap-1.5">
            <span
              className={cn(
                "truncate leading-snug",
                styles.title,
                isActive ? "font-semibold" : "font-medium",
              )}
            >
              {threadLeadTitle(thread)}
            </span>
            <span
              className={cn(
                "inline-flex shrink-0 items-center gap-0.5 text-muted-foreground tabular-nums",
                styles.time,
              )}
              title={
                queue ? "Esperando desde que pasó a Por contactar" : undefined
              }
            >
              {queue ? <ClockIcon className={styles.timeIcon} /> : null}
              {queue
                ? formatWaiting(thread.handedOffAt)
                : formatRelative(thread.lastMessageAt)}
            </span>
          </div>
          <p
            className={cn(
              "truncate leading-snug text-muted-foreground",
              styles.preview,
            )}
          >
            {preview}
          </p>
          <div
            className={cn(
              "flex min-w-0 items-center gap-1.5 pt-0.5 text-muted-foreground",
              styles.meta,
            )}
          >
            <StatusDot tone={stageMeta.tone} className="size-1.5" />
            <span
              className={cn(
                "truncate",
                assignee ? "max-w-[55%] shrink-0" : "min-w-0",
              )}
            >
              {stageMeta.label}
            </span>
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
            {assignee && assigneeLabel ? (
              <span title={assignee.email} className="min-w-0 truncate">
                · {assigneeLabel}
              </span>
            ) : null}
            {thread.lastOutboundFailed ||
            thread.wroteAgain ||
            thread.crm?.status === "failed" ? (
              <span className="ml-auto flex shrink-0 items-center gap-1">
                {thread.lastOutboundFailed ? (
                  <span
                    title="El último mensaje de WhatsApp no se pudo enviar"
                    className={cn(
                      "inline-flex items-center gap-0.5 rounded-full bg-destructive/12 px-1.5 py-0.5 leading-none font-medium text-destructive",
                      styles.newBadge,
                    )}
                  >
                    <CircleAlertIcon className="size-2.5 shrink-0" />
                    No enviado
                  </span>
                ) : null}
                {thread.wroteAgain ? (
                  <span
                    title="El lead volvió a escribir"
                    className={cn(
                      "rounded-full bg-primary/12 px-1.5 py-0.5 leading-none font-medium text-primary",
                      styles.newBadge,
                    )}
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

export function CompactThreadRowSkeleton({
  variant,
  count = 6,
}: {
  variant: CompactThreadListVariant;
  count?: number;
}) {
  const styles = VARIANT_STYLES[variant];
  return (
    <>
      {Array.from({ length: count }, (_, index) => (
        <li key={index} className={cn("flex items-start", styles.skeletonRow)}>
          <Skeleton
            className={cn("mt-0.5 shrink-0 rounded-full", styles.avatar)}
          />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <div className="flex justify-between gap-2">
              <Skeleton className={styles.skeletonTitle} />
              <Skeleton className={styles.skeletonTime} />
            </div>
            <Skeleton className={styles.skeletonPreview} />
            <Skeleton className={styles.skeletonMeta} />
          </div>
        </li>
      ))}
    </>
  );
}
