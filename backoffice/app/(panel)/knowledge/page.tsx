"use client";

import { useMemo, useRef, useState } from "react";
import { GlobeIcon, LockIcon, PaperclipIcon, UploadIcon } from "lucide-react";
import { FilePreviewDialog } from "@/components/knowledge/file-preview-dialog";
import {
  KnowledgeBrowser,
  type KnowledgeBrowserHandle,
} from "@/components/knowledge/knowledge-browser";
import {
  MarkdownDocumentDialog,
  type MarkdownDocumentRequest,
} from "@/components/knowledge/markdown-document-dialog";
import { useUploadQueue } from "@/components/knowledge/upload-dropzone";
import { UsageCard } from "@/components/knowledge/usage-card";
import { Panel, Section } from "@/components/panel";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { buildKnowledgeTree } from "@/lib/knowledge-tree";
import { useKnowledgeFiles } from "@/lib/queries";
import type { KnowledgeFile } from "@/lib/types";

type UploadMode = "internal" | "public" | "attach_only";

export default function KnowledgePage() {
  const query = useKnowledgeFiles();
  const browserRef = useRef<KnowledgeBrowserHandle>(null);
  const [preview, setPreview] = useState<KnowledgeFile | null>(null);
  const [markdownDoc, setMarkdownDoc] =
    useState<MarkdownDocumentRequest | null>(null);
  const [uploadMode, setUploadMode] = useState<UploadMode>("internal");
  const accept = query.data?.acceptedExtensions ?? [];
  const queue = useUploadQueue(
    accept,
    uploadMode === "internal" ? "internal" : "public",
    uploadMode === "attach_only" ? false : true,
  );
  const files = query.data?.files ?? [];
  const tree = useMemo(
    () =>
      buildKnowledgeTree(query.data?.folders ?? [], query.data?.files ?? []),
    [query.data?.folders, query.data?.files],
  );

  return (
    <div className="@container/content flex flex-col gap-4 px-4 lg:px-6">
      <Section
        title="Archivos del asistente"
        description="Sube documentos internos (solo conocimiento para responder) o archivos públicos (brochures, PDFs e imágenes que el asistente y los asesores pueden enviar al lead)."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Tabs
              value={uploadMode}
              onValueChange={(value) => {
                if (
                  value === "internal" ||
                  value === "public" ||
                  value === "attach_only"
                )
                  setUploadMode(value);
              }}
            >
              <TabsList aria-label="Visibilidad al subir" className="h-9">
                <TabsTrigger value="internal" className="px-2.5 text-xs">
                  <LockIcon className="size-3.5" />
                  Interno
                </TabsTrigger>
                <TabsTrigger value="public" className="px-2.5 text-xs">
                  <GlobeIcon className="size-3.5" />
                  Público
                </TabsTrigger>
                <TabsTrigger value="attach_only" className="px-2.5 text-xs">
                  <PaperclipIcon className="size-3.5" />
                  Solo adjuntable
                </TabsTrigger>
              </TabsList>
            </Tabs>
            <Button onClick={() => queue.pick()} disabled={!query.data}>
              <UploadIcon />
              Subir archivos
            </Button>
          </div>
        }
      >
        {query.isError ? (
          <Alert variant="destructive">
            <AlertTitle>No se pudieron cargar los archivos</AlertTitle>
            <AlertDescription>{query.error.message}</AlertDescription>
          </Alert>
        ) : null}

        {query.data ? (
          <UsageCard usage={query.data.usage} fileCount={files.length} />
        ) : (
          <Skeleton className="h-18 w-full rounded-xl" />
        )}

        {query.data ? (
          <KnowledgeBrowser
            ref={browserRef}
            data={query.data}
            accept={accept}
            queue={queue}
            onPreview={setPreview}
            onCreateDocument={(folderId) =>
              setMarkdownDoc({ mode: "create", folderId })
            }
            onEditFile={(file) => setMarkdownDoc({ mode: "edit", file })}
          />
        ) : query.isPending ? (
          <Panel>
            <div className="flex flex-col gap-2 p-5">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
            </div>
          </Panel>
        ) : null}
        {files.length > 0 || (query.data?.folders.length ?? 0) > 0 ? (
          <p className="-mt-2 text-xs text-muted-foreground">
            Los archivos marcados como <strong>Público</strong> pueden ser
            enviados al lead por el asistente o desde el chat. Si marcas uno
            como <strong>Solo adjuntable</strong>, sigue disponible para enviar
            sin consumir caracteres del conocimiento. Las imágenes se suben
            siempre como públicas.
          </p>
        ) : null}
      </Section>
      {queue.input}

      <FilePreviewDialog
        file={preview}
        onEdit={(file) => setMarkdownDoc({ mode: "edit", file })}
        onClose={() => setPreview(null)}
      />

      {query.data ? (
        <MarkdownDocumentDialog
          request={markdownDoc}
          tree={tree}
          usage={query.data.usage}
          onCreated={(folderId) => browserRef.current?.openPath(folderId)}
          onClose={() => setMarkdownDoc(null)}
        />
      ) : null}
    </div>
  );
}
