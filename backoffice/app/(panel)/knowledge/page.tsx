"use client";

import { KnowledgeWorkspace } from "@/components/knowledge/knowledge-workspace";
import { Panel } from "@/components/panel";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { useKnowledgeFiles } from "@/lib/queries";

export default function KnowledgePage() {
  const query = useKnowledgeFiles();

  return (
    <div className="flex min-h-0 flex-1 flex-col px-4 lg:px-6">
      {query.isError ? (
        <Alert variant="destructive">
          <AlertTitle>No se pudieron cargar los archivos</AlertTitle>
          <AlertDescription>{query.error.message}</AlertDescription>
        </Alert>
      ) : query.data ? (
        <KnowledgeWorkspace data={query.data} />
      ) : (
        <Panel className="flex min-h-0 flex-1 divide-y-0 overflow-hidden">
          <div className="flex min-h-0 flex-1 flex-col p-3.5 lg:w-[272px] lg:flex-none lg:border-r lg:border-border/70 2xl:w-[300px]">
            <Skeleton className="h-7 w-32 rounded-md" />
            <div className="mt-4 flex flex-col gap-2">
              <Skeleton className="h-8 w-full rounded-lg" />
              <Skeleton className="h-8 w-5/6 rounded-lg" />
              <Skeleton className="h-8 w-full rounded-lg" />
              <Skeleton className="h-8 w-4/5 rounded-lg" />
            </div>
            <div className="mt-auto pt-4">
              <Skeleton className="h-8 w-full rounded-md" />
            </div>
          </div>
          <div className="hidden min-h-0 min-w-0 flex-1 flex-col items-center justify-center p-8 lg:flex">
            <Skeleton className="size-12 rounded-full" />
            <Skeleton className="mt-4 h-6 w-56 rounded-md" />
            <Skeleton className="mt-2 h-4 w-72 rounded-md" />
            <Skeleton className="mt-6 h-9 w-64 rounded-lg" />
          </div>
        </Panel>
      )}
    </div>
  );
}
