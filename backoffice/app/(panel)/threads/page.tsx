"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef } from "react";
import {
  BotIcon,
  ChevronDownIcon,
  HandIcon,
  UserRoundCheckIcon,
} from "lucide-react";
import { cn } from "cn";
import { Notice, Panel } from "@/components/panel";
import { PushOptInBanner } from "@/components/push/push-opt-in-banner";
import {
  CompactThreadFilterBar,
  countForStage,
} from "@/components/threads/compact-thread-list";
import { ThreadsSearch } from "@/components/threads/threads-search";
import { ThreadsTable } from "@/components/threads/threads-table";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import {
  useMe,
  useSettings,
  useThreads,
  useThreadsSummary,
} from "@/lib/queries";
import { BOT_FILTERS, isBotFilter, stageFiltersFor } from "@/lib/thread-status";
import {
  buildThreadFilterQuery,
  hasActiveThreadFilters,
  parseThreadUrlFilters,
  updateThreadFilterParams,
  type ThreadUrlFilters,
} from "@/lib/thread-filters";

function ThreadsView() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const me = useMe();
  const settings = useSettings();
  const companyStages = settings.data?.config.stages;
  const stageFilters = stageFiltersFor(companyStages);
  // A platform admin in support access has no operator row here, so nothing is "theirs".
  const canBeAssigned = me.data ? !me.data.supportAccess : false;
  const myEmail = canBeAssigned ? (me.data?.operator?.email ?? null) : null;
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
  const filterQuery = buildThreadFilterQuery(filters);

  // The strip scrolls sideways once it overflows: keep the chosen stage in view, even from a link.
  const stageStrip = useRef<HTMLDivElement>(null);
  const stageCount = stageFilters.length;
  useEffect(() => {
    const strip = stageStrip.current;
    if (!strip || strip.offsetParent === null) return;
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    strip.querySelector<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      inline: "nearest",
      block: "nearest",
    });
  }, [stage, stageCount]);

  const rows = threads.data?.pages.flatMap((page) => page.threads) ?? [];
  const counts = summary.data;
  const waiting = counts?.bot.needs_human ?? 0;
  const botLabel =
    BOT_FILTERS.find((filter) => filter.value === bot)?.label ?? "";

  return (
    <div className="@container/content flex flex-col gap-4 px-4 max-lg:gap-2 max-lg:px-0 lg:px-6">
      <ThreadsSearch
        search={search}
        onSearch={(q) => setParams({ search: q })}
        className="max-lg:hidden"
      />

      <div className="max-lg:px-4 empty:hidden">
        <PushOptInBanner />
      </div>

      {waiting > 0 && bot !== "needs_human" ? (
        <div className="max-lg:hidden">
          <Notice
            tone="warning"
            icon={<HandIcon />}
            title={
              waiting === 1
                ? "1 conversación espera a un asesor"
                : `${waiting} conversaciones esperan a un asesor`
            }
            action={
              <Button
                size="sm"
                variant="accent"
                onClick={() => setParams({ bot: "needs_human", stage: "all" })}
              >
                Ver
              </Button>
            }
          >
            El asistente está detenido hasta que alguien atienda la
            conversación.
          </Notice>
        </div>
      ) : null}

      <Panel className="divide-y-0 max-lg:rounded-none max-lg:border-y max-lg:border-border/70 max-lg:ring-0">
        <div className="flex flex-col gap-2 px-3 pt-3 pb-1 max-lg:hidden">
          <div
            ref={stageStrip}
            role="group"
            aria-label="Filtrar por etapa"
            className="-mx-3 flex scroll-px-8 gap-1 overflow-x-auto px-3 scroll-fade-x scrollbar-none"
          >
            {stageFilters.map((filter) => {
              const count = countForStage(counts, filter.value);
              const selected = stage === filter.value;
              const attention =
                filter.value === "to_contact" && (count ?? 0) > 0;
              return (
                <Button
                  key={filter.value}
                  aria-pressed={selected}
                  size="sm"
                  variant={selected ? "secondary" : "ghost"}
                  className={cn(
                    "shrink-0",
                    selected
                      ? "text-foreground hover:bg-secondary"
                      : "text-muted-foreground",
                  )}
                  onClick={() => setParams({ stage: filter.value })}
                >
                  {filter.label}
                  {count !== undefined ? (
                    <span
                      className={cn(
                        "rounded-full px-1.5 text-xs tabular-nums",
                        attention
                          ? "bg-primary/12 font-medium text-primary"
                          : "text-muted-foreground",
                      )}
                    >
                      {count}
                    </span>
                  ) : null}
                </Button>
              );
            })}
          </div>
          <div className="flex items-center gap-2 sm:flex-wrap">
            {canBeAssigned ? (
              <Button
                size="sm"
                variant={mine ? "secondary" : "outline"}
                aria-pressed={mine}
                className={cn("min-w-0", mine && "text-foreground")}
                onClick={() => setParams({ mine: !mine })}
              >
                <UserRoundCheckIcon />
                <span className="truncate">Asignadas a mí</span>
                {counts?.mine ? (
                  <span className="rounded px-1 text-xs text-muted-foreground tabular-nums">
                    {stage === "to_contact"
                      ? counts.mine.toContact
                      : counts.mine.all}
                  </span>
                ) : null}
              </Button>
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    size="sm"
                    variant={bot === "all" ? "outline" : "secondary"}
                    aria-label="Filtrar por asistente"
                    className="min-w-0"
                  />
                }
              >
                <BotIcon />
                <span className="truncate">{botLabel}</span>
                <ChevronDownIcon className="text-muted-foreground" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-48">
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
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <CompactThreadFilterBar
          variant="mobile"
          filters={filters}
          onChangeFilters={setParams}
          stageFilters={stageFilters}
          companyStages={companyStages}
          counts={counts}
          canBeAssigned={canBeAssigned}
          className="lg:hidden"
        />

        {stage === "to_contact" ? (
          <p className="px-4 pt-1 text-[13px] text-muted-foreground max-lg:border-b max-lg:border-border/60 max-lg:py-2 max-lg:text-xs">
            Ordenados por mayor tiempo de espera.
          </p>
        ) : null}

        {threads.isError ? (
          <div className="p-3 max-lg:px-4">
            <Alert variant="destructive">
              <AlertTitle>No se pudieron cargar las conversaciones</AlertTitle>
              <AlertDescription>{threads.error.message}</AlertDescription>
            </Alert>
          </div>
        ) : (
          <>
            <ThreadsTable
              threads={rows}
              loading={threads.isPending}
              filtered={hasActiveThreadFilters(filters)}
              queue={stage === "to_contact"}
              filterQuery={filterQuery}
              stages={companyStages}
              myEmail={myEmail}
            />
            {threads.hasNextPage ? (
              <div className="flex justify-center pt-1 pb-4">
                <Button
                  variant="link"
                  size="sm"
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
      </Panel>
    </div>
  );
}

export default function ThreadsPage() {
  return (
    <Suspense fallback={null}>
      <ThreadsView />
    </Suspense>
  );
}
