"use client";

import Link from "next/link";
import { cn } from "cn";
import { useRouter } from "next/navigation";
import { MessagesSquareIcon, SearchXIcon } from "lucide-react";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatRelative, formatWaiting } from "@/lib/format";
import { threadLeadSubtitle, threadLeadTitle } from "@/lib/thread-filters";
import type { StageConfig, Thread } from "@/lib/types";
import { AssigneePicker } from "./assignee-picker";
import {
  CompactThreadRow,
  CompactThreadRowSkeleton,
} from "./compact-thread-list";
import { LeadAvatar } from "./lead-avatar";
import { CrmIndicator } from "./crm-indicator";
import { StagePicker } from "./stage-picker";
import {
  BotBadge,
  ColumnHelp,
  SendFailedBadge,
  WroteAgainBadge,
} from "./status-badge";

const HEAD = "h-10 text-xs font-medium text-muted-foreground";

export function ThreadsTable({
  threads,
  loading,
  filtered,
  queue,
  filterQuery = "",
  stages,
  myEmail,
}: {
  threads: Thread[];
  loading: boolean;
  filtered: boolean;
  /** Por contactar: the last column is how long each lead has waited. */
  queue: boolean;
  filterQuery?: string;
  stages?: StageConfig[];
  myEmail?: string | null;
}) {
  if (!loading && threads.length === 0) {
    return (
      <Empty className="border-0">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            {filtered ? <SearchXIcon /> : <MessagesSquareIcon />}
          </EmptyMedia>
          <EmptyTitle>
            {filtered ? "No hay resultados" : "Sin conversaciones"}
          </EmptyTitle>
          <EmptyDescription>
            {filtered
              ? "Prueba con otros filtros o términos de búsqueda."
              : "Las conversaciones aparecerán aquí cuando un lead escriba por WhatsApp."}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div>
      <div className="px-2 pt-1 pb-2 max-lg:hidden">
        <DesktopTable
          threads={threads}
          loading={loading}
          queue={queue}
          filterQuery={filterQuery}
        />
      </div>
      <ul className="divide-y divide-border/60 lg:hidden">
        {loading ? (
          <CompactThreadRowSkeleton variant="mobile" count={6} />
        ) : (
          threads.map((thread) => (
            <CompactThreadRow
              key={thread.id}
              variant="mobile"
              thread={thread}
              href={`/threads/${encodeURIComponent(thread.id)}${filterQuery}`}
              queue={queue}
              stages={stages}
              myEmail={myEmail}
            />
          ))
        )}
      </ul>
    </div>
  );
}

function DesktopTable({
  threads,
  loading,
  queue,
  filterQuery,
}: {
  threads: Thread[];
  loading: boolean;
  queue: boolean;
  filterQuery: string;
}) {
  const router = useRouter();
  // A company with HubSpot off gets no HubSpot status on its threads, so the column goes.
  const hubspot = loading || threads.some((thread) => thread.crm !== null);
  return (
    <Table className="table-fixed">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className={`${HEAD} w-[26%] pl-3`}>Lead</TableHead>
          <TableHead className={`${HEAD} w-40`}>
            <span className="flex items-center gap-1">
              Etapa
              <ColumnHelp column="stage" />
            </span>
          </TableHead>
          <TableHead className={`${HEAD} w-36`}>
            <span className="flex items-center gap-1">
              Asistente
              <ColumnHelp column="bot" />
            </span>
          </TableHead>
          <TableHead className={`${HEAD} hidden @5xl/content:table-cell`}>
            Último mensaje
          </TableHead>
          <TableHead className={`${HEAD} w-40`}>Asignado</TableHead>
          {hubspot ? (
            <TableHead className={`${HEAD} w-20 text-center`}>
              HubSpot
            </TableHead>
          ) : null}
          <TableHead className={`${HEAD} w-28 pr-3 text-right`}>
            {queue ? "Esperando" : "Actividad"}
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {loading
          ? Array.from({ length: 6 }, (_, index) => (
              <TableRow key={index} className="hover:bg-transparent">
                <TableCell className="pl-3">
                  <div className="flex items-center gap-3">
                    <Skeleton className="size-10 rounded-full" />
                    <div className="flex flex-col gap-1.5">
                      <Skeleton className="h-3.5 w-32" />
                      <Skeleton className="h-3 w-24" />
                    </div>
                  </div>
                </TableCell>
                <TableCell>
                  <Skeleton className="h-5 w-24 rounded-full" />
                </TableCell>
                <TableCell>
                  <Skeleton className="h-5 w-24 rounded-full" />
                </TableCell>
                <TableCell className="hidden @5xl/content:table-cell">
                  <Skeleton className="h-3.5 w-full max-w-md" />
                </TableCell>
                <TableCell>
                  <Skeleton className="h-3.5 w-20" />
                </TableCell>
                {hubspot ? <TableCell /> : null}
                <TableCell className="pr-3">
                  <Skeleton className="ml-auto h-3 w-12" />
                </TableCell>
              </TableRow>
            ))
          : threads.map((thread, index) => {
              const href = `/threads/${encodeURIComponent(thread.id)}${filterQuery}`;
              return (
                <TableRow
                  key={thread.id}
                  className={cn(
                    "cursor-pointer",
                    index % 2 === 0 &&
                      "[--avatar-ring:var(--muted)] *:bg-muted",
                  )}
                  onClick={() => router.push(href)}
                >
                  <TableCell className="pl-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <LeadAvatar thread={thread} className="size-10" />
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <Link
                            href={href}
                            className="max-w-full truncate text-sm font-medium outline-none hover:underline focus-visible:underline"
                            onClick={(event) => event.stopPropagation()}
                          >
                            {threadLeadTitle(thread)}
                          </Link>
                          <WroteAgainBadge thread={thread} />
                          <SendFailedBadge thread={thread} />
                        </div>
                        <span className="truncate text-xs text-muted-foreground tabular-nums">
                          {threadLeadSubtitle(thread)}
                        </span>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell onClick={(event) => event.stopPropagation()}>
                    <StagePicker thread={thread} size="compact" />
                  </TableCell>
                  <TableCell>
                    <BotBadge activity={thread.botActivity} />
                  </TableCell>
                  <TableCell className="hidden @5xl/content:table-cell">
                    <p className="truncate text-muted-foreground">
                      {thread.lastMessagePreview ?? "—"}
                    </p>
                  </TableCell>
                  <TableCell onClick={(event) => event.stopPropagation()}>
                    <AssigneePicker thread={thread} size="compact" />
                  </TableCell>
                  {hubspot ? (
                    <TableCell
                      className="text-center"
                      onClick={(event) => event.stopPropagation()}
                    >
                      {thread.crm ? <CrmIndicator crm={thread.crm} /> : null}
                    </TableCell>
                  ) : null}
                  <TableCell className="pr-3 text-right text-xs text-muted-foreground tabular-nums">
                    {queue
                      ? formatWaiting(thread.handedOffAt)
                      : formatRelative(thread.lastMessageAt)}
                  </TableCell>
                </TableRow>
              );
            })}
      </TableBody>
    </Table>
  );
}
