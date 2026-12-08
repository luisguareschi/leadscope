"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef } from "react";
import { MessagesSquareIcon, SearchXIcon } from "lucide-react";
import { Panel } from "@/components/panel";
import {
  CompactThreadFilterBar,
  CompactThreadRow,
  CompactThreadRowSkeleton,
} from "@/components/threads/compact-thread-list";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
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
  threadsIndexHref,
  updateThreadFilterParams,
  type ThreadUrlFilters,
} from "@/lib/thread-filters";
import { stageFiltersFor } from "@/lib/thread-status";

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
      <ul className="flex flex-col gap-1 p-1.5">
        <CompactThreadRowSkeleton variant="sidebar" count={8} />
      </ul>
    </Panel>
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

  const rows = useMemo(
    () => threads.data?.pages.flatMap((page) => page.threads) ?? [],
    [threads.data?.pages],
  );
  const counts = summary.data;
  const filtered = hasActiveThreadFilters(filters);

  const listRef = useRef<HTMLDivElement>(null);
  const scrolledForId = useRef<string | null>(null);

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
      <CompactThreadFilterBar
        variant="sidebar"
        filters={filters}
        onChangeFilters={setParams}
        stageFilters={stageFilters}
        companyStages={companyStages}
        counts={counts}
        canBeAssigned={canBeAssigned}
        backHref={threadsIndexHref(filters)}
      />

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
          <ul className="flex flex-col gap-1">
            <CompactThreadRowSkeleton variant="sidebar" count={8} />
          </ul>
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
                <CompactThreadRow
                  key={thread.id}
                  variant="sidebar"
                  thread={thread}
                  active={thread.id === activeThreadId}
                  queue={stage === "to_contact"}
                  href={threadDetailHref(thread.id, filters)}
                  stages={companyStages}
                  myEmail={myEmail}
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
