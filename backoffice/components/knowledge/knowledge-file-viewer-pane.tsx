"use client";

import { Fragment, useState } from "react";
import {
  ArrowLeftIcon,
  DownloadIcon,
  EllipsisVerticalIcon,
  ExternalLinkIcon,
  EyeIcon,
  FileTextIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useIsIOS } from "@/hooks/use-is-ios-pwa";
import { formatBytes, formatNumber, formatRelative } from "@/lib/format";
import type { KnowledgeTree } from "@/lib/knowledge-tree";
import { useFetchBlob, useKnowledgeFileText } from "@/lib/queries";
import type { KnowledgeFile } from "@/lib/types";
import {
  filePreviewKind,
  useVisualBlob,
  VisualPreviewPane,
  type MediaPreviewKind,
} from "./file-preview-dialog";
import {
  AttachOnlyBadge,
  FormatIcon,
  isAttachOnly,
  KnowledgeFileMenuItems,
  VisibilityBadge,
  type KnowledgeFileActions,
} from "./knowledge-shared";

type ViewerTab = "visual" | "text";

export function KnowledgeFileViewerPane({
  file,
  tree,
  fileActions,
  onClose,
}: {
  file: KnowledgeFile;
  tree: KnowledgeTree;
  fileActions: KnowledgeFileActions;
  onClose: () => void;
}) {
  const fetchBlob = useFetchBlob();
  const isIOS = useIsIOS();
  const [activeTab, setActiveTab] = useState<ViewerTab>("visual");
  const [downloading, setDownloading] = useState(false);

  const kind = filePreviewKind(file);
  const hasPdfTabs = kind === "pdf" && file.charCount > 0;
  const visualKind: MediaPreviewKind | null =
    kind === "image" || kind === "pdf" ? kind : null;
  const visualActive =
    kind === "image" || (kind === "pdf" && activeTab === "visual");
  const textActive =
    file.charCount > 0 &&
    (kind === "text" || (kind === "pdf" && activeTab === "text"));
  const downloadPath = `/internal/knowledge/files/${file.id}/download?v=${encodeURIComponent(file.updatedAt)}`;

  const blobState = useVisualBlob({
    enabled: visualKind !== null,
    downloadPath,
    kind: visualKind,
    mimeType: file.mimeType,
  });

  const textQuery = useKnowledgeFileText(textActive ? file.id : null);

  const openInNewTab = () => {
    if (!blobState?.blob) return;
    const tabUrl = URL.createObjectURL(blobState.blob);
    window.open(tabUrl, "_blank", "noopener,noreferrer");
  };

  const downloadFile = async () => {
    if (!file.hasFile) return;
    setDownloading(true);
    try {
      const blob = blobState?.blob ?? (await fetchBlob(downloadPath));
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = file.name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5_000);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "No se pudo descargar.",
      );
    } finally {
      setDownloading(false);
    }
  };

  const segments = tree.path(file.folderId);
  const attachOnly = isAttachOnly(file);
  const isLegacyPdf = file.format === "pdf" && !file.hasFile;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Top bar */}
      <div className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/70 px-3 py-1.5 sm:px-4">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-ml-1.5 shrink-0 lg:hidden"
            onClick={onClose}
          >
            <ArrowLeftIcon />
            Conocimiento
          </Button>
          <nav
            aria-label="Ubicación del archivo"
            className="hidden min-w-0 items-center gap-1.5 text-xs text-muted-foreground lg:flex"
          >
            <button
              type="button"
              onClick={onClose}
              className="shrink-0 transition-colors outline-none hover:text-foreground focus-visible:underline"
            >
              Conocimiento
            </button>
            {segments.map((segment, index) => (
              <Fragment key={`${segment}-${index}`}>
                <span aria-hidden className="shrink-0 text-muted-foreground/50">
                  /
                </span>
                <span className="truncate">{segment}</span>
              </Fragment>
            ))}
            <span aria-hidden className="shrink-0 text-muted-foreground/50">
              /
            </span>
            <span className="truncate font-medium text-foreground">
              {file.name}
            </span>
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {attachOnly ? (
            <AttachOnlyBadge className="hidden sm:inline-flex" />
          ) : (
            <VisibilityBadge
              visibility={file.visibility}
              className="hidden sm:inline-flex"
            />
          )}

          {blobState?.blob ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={openInNewTab}
            >
              <ExternalLinkIcon />
              <span className="hidden sm:inline">Abrir en nueva pestaña</span>
            </Button>
          ) : null}

          {file.hasFile ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={downloading}
              onClick={() => void downloadFile()}
            >
              {downloading ? <Spinner /> : <DownloadIcon />}
              <span className="hidden sm:inline">Descargar</span>
            </Button>
          ) : null}

          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Acciones para ${file.name}`}
                />
              }
            >
              <EllipsisVerticalIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              <KnowledgeFileMenuItems file={file} actions={fileActions} />
            </DropdownMenuContent>
          </DropdownMenu>

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Cerrar archivo"
            className="hidden lg:inline-flex"
            onClick={onClose}
          >
            <XIcon />
          </Button>
        </div>
      </div>

      {/* Metadata bar */}
      <div className="flex shrink-0 flex-col gap-1 border-b border-border/60 bg-muted/25 px-4 py-2.5 text-xs text-muted-foreground">
        <div className="flex items-center gap-2 text-sm font-medium text-foreground lg:hidden">
          <FormatIcon format={file.format} className="size-4 shrink-0" />
          <span className="min-w-0 truncate">{file.name}</span>
        </div>
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 tabular-nums">
          <span>{file.formatLabel}</span>
          <span aria-hidden>·</span>
          <span>{formatBytes(file.sizeBytes)}</span>
          {file.charCount > 0 ? (
            <>
              <span aria-hidden>·</span>
              <span>
                {formatNumber(file.charCount)} caracteres extraídos
                {!file.includeInPrompt ? " (solo adjuntable)" : ""}
              </span>
            </>
          ) : null}
          <span aria-hidden>·</span>
          <span>Actualizado {formatRelative(file.updatedAt)}</span>
          {file.uploadedBy ? (
            <>
              <span aria-hidden>·</span>
              <span className="truncate">{file.uploadedBy}</span>
            </>
          ) : null}
        </div>
        {file.description ? (
          <p className="text-foreground/80">{file.description}</p>
        ) : null}
      </div>

      {/* Viewer body */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-4 lg:p-5">
        {hasPdfTabs ? (
          <Tabs
            value={activeTab}
            onValueChange={(value) => {
              if (value === "visual" || value === "text") setActiveTab(value);
            }}
            className="shrink-0"
          >
            <TabsList className="h-9">
              <TabsTrigger value="visual" className="px-3 text-xs">
                <EyeIcon className="size-3.5" />
                Vista previa
              </TabsTrigger>
              <TabsTrigger value="text" className="px-3 text-xs">
                <FileTextIcon className="size-3.5" />
                Texto extraído
              </TabsTrigger>
            </TabsList>
          </Tabs>
        ) : null}

        {visualActive && visualKind ? (
          <VisualPreviewPane
            kind={visualKind}
            name={file.name}
            loading={blobState === null}
            error={blobState?.error ?? null}
            url={blobState?.url ?? null}
            isIOS={isIOS}
            onOpenNewTab={openInNewTab}
            fillHeight
          />
        ) : textActive ? (
          <div className="min-h-0 flex-1 overflow-y-auto rounded-xl bg-muted/60 p-4">
            {textQuery.data ? (
              <pre className="font-mono text-xs leading-relaxed whitespace-pre-wrap">
                {textQuery.data.file.text}
              </pre>
            ) : textQuery.isError ? (
              <p className="text-sm text-destructive">
                {textQuery.error.message}
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-5/6" />
                <Skeleton className="h-4 w-2/3" />
              </div>
            )}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 rounded-xl bg-muted/40 px-6 py-10 text-center">
            <span className="flex size-12 items-center justify-center rounded-full border border-border/60 bg-background">
              <FormatIcon format={file.format} className="size-5" />
            </span>
            <p className="text-sm font-medium text-foreground">
              Sin vista previa disponible
            </p>
            <p className="max-w-sm text-xs leading-relaxed text-pretty text-muted-foreground">
              {isLegacyPdf
                ? "Este PDF se subió antes de guardar el archivo original. Reemplázalo para ver la vista previa visual."
                : "Este archivo no tiene texto extraído ni vista previa visual. Puedes descargarlo o subir una nueva versión."}
            </p>
            <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
              {file.hasFile ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={downloading}
                  onClick={() => void downloadFile()}
                >
                  {downloading ? <Spinner /> : <DownloadIcon />}
                  Descargar archivo
                </Button>
              ) : null}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => fileActions.onReplace(file)}
              >
                <RefreshCwIcon />
                Reemplazar
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
