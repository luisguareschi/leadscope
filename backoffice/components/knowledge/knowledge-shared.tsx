"use client";

import {
  AlignLeftIcon,
  ArrowRightLeftIcon,
  BookOpenIcon,
  DownloadIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FileTypeIcon,
  GlobeIcon,
  ImageIcon,
  LockIcon,
  PaperclipIcon,
  PencilIcon,
  PresentationIcon,
  RefreshCwIcon,
  Trash2Icon,
} from "lucide-react";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import type { KnowledgeFile } from "@/lib/types";
import { cn } from "@/lib/utils";

export type UploadMode = "internal" | "public" | "attach_only";

export type CreateKnowledgeKind = "md" | "xlsx" | "csv";

export type KnowledgeSelection =
  | { kind: "empty" }
  | { kind: "file"; fileId: string }
  | { kind: "new-markdown"; folderId: string | null }
  | {
      kind: "new-spreadsheet";
      format: "xlsx" | "csv";
      folderId: string | null;
    };

export type KnowledgeFileActions = {
  onDownload: (file: KnowledgeFile) => void;
  onToggleVisibility: (file: KnowledgeFile) => void;
  onToggleIncludeInPrompt: (file: KnowledgeFile) => void;
  onRename: (file: KnowledgeFile) => void;
  onEditDescription: (file: KnowledgeFile) => void;
  onMove: (file: KnowledgeFile) => void;
  onReplace: (file: KnowledgeFile) => void;
  onDelete: (file: KnowledgeFile) => void;
};

export function isAttachOnly(file: KnowledgeFile): boolean {
  return (
    file.visibility === "public" && !file.includeInPrompt && file.charCount > 0
  );
}

export function FormatIcon({
  format,
  className,
}: {
  format: string;
  className?: string;
}) {
  if (["jpg", "png", "webp"].includes(format)) {
    return <ImageIcon className={cn("size-4 text-sky-600", className)} />;
  }
  if (["xlsx", "xls", "ods", "csv"].includes(format)) {
    return (
      <FileSpreadsheetIcon
        className={cn("size-4 text-emerald-600", className)}
      />
    );
  }
  if (format === "pptx") {
    return (
      <PresentationIcon className={cn("size-4 text-orange-600", className)} />
    );
  }
  if (format === "pdf") {
    return <FileTypeIcon className={cn("size-4 text-red-600", className)} />;
  }
  return <FileTextIcon className={cn("size-4 text-primary", className)} />;
}

export function AttachOnlyBadge({ className }: { className?: string }) {
  return (
    <span
      title="No entra al conocimiento del asistente ni consume caracteres; solo se envía como adjunto."
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/12 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400",
        className,
      )}
    >
      <PaperclipIcon className="size-2.5" />
      Solo adjuntable
    </span>
  );
}

export function VisibilityBadge({
  visibility,
  className,
}: {
  visibility: KnowledgeFile["visibility"];
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
        visibility === "public"
          ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400"
          : "bg-muted text-muted-foreground",
        className,
      )}
    >
      {visibility === "public" ? (
        <>
          <GlobeIcon className="size-2.5" />
          Público
        </>
      ) : (
        <>
          <LockIcon className="size-2.5" />
          Interno
        </>
      )}
    </span>
  );
}

export function NewKnowledgeFileMenuItems({
  onSelect,
}: {
  onSelect: (kind: CreateKnowledgeKind) => void;
}) {
  return (
    <>
      <DropdownMenuItem onClick={() => onSelect("md")}>
        <FileTextIcon className="text-primary" />
        <span className="flex-1">Documento Markdown</span>
        <span className="font-mono text-[11px] text-muted-foreground">.md</span>
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => onSelect("xlsx")}>
        <FileSpreadsheetIcon className="text-emerald-600" />
        <span className="flex-1">Hoja de cálculo Excel</span>
        <span className="font-mono text-[11px] text-muted-foreground">
          .xlsx
        </span>
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => onSelect("csv")}>
        <FileSpreadsheetIcon className="text-emerald-600" />
        <span className="flex-1">Archivo CSV</span>
        <span className="font-mono text-[11px] text-muted-foreground">
          .csv
        </span>
      </DropdownMenuItem>
    </>
  );
}

export function KnowledgeFileMenuItems({
  file,
  actions,
  includeInlineEditable = true,
}: {
  file: KnowledgeFile;
  actions: KnowledgeFileActions;
  /** When false (inline Markdown editor), hides Renombrar/Editar descripción/Reemplazar since title & description are inline. */
  includeInlineEditable?: boolean;
}) {
  const canToggleVisibility =
    (file.visibility === "public" && file.charCount > 0) ||
    (file.visibility === "internal" && file.hasFile);
  const canToggleInclude = file.visibility === "public" && file.charCount > 0;
  const hasTopActions = file.hasFile || canToggleVisibility || canToggleInclude;

  return (
    <>
      {file.hasFile ? (
        <DropdownMenuItem onClick={() => actions.onDownload(file)}>
          <DownloadIcon />
          Descargar archivo
        </DropdownMenuItem>
      ) : null}
      {canToggleVisibility ? (
        <DropdownMenuItem onClick={() => actions.onToggleVisibility(file)}>
          {file.visibility === "public" ? (
            <>
              <LockIcon />
              Hacer interno (solo conocimiento)
            </>
          ) : (
            <>
              <GlobeIcon />
              Hacer público (enviable al lead)
            </>
          )}
        </DropdownMenuItem>
      ) : null}
      {canToggleInclude ? (
        <DropdownMenuItem onClick={() => actions.onToggleIncludeInPrompt(file)}>
          {file.includeInPrompt ? (
            <>
              <PaperclipIcon />
              Excluir del conocimiento (solo adjuntable)
            </>
          ) : (
            <>
              <BookOpenIcon />
              Incluir en el conocimiento
            </>
          )}
        </DropdownMenuItem>
      ) : null}
      {hasTopActions ? <DropdownMenuSeparator /> : null}
      {includeInlineEditable ? (
        <>
          <DropdownMenuItem onClick={() => actions.onRename(file)}>
            <PencilIcon />
            Renombrar
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => actions.onEditDescription(file)}>
            <AlignLeftIcon />
            Editar descripción
          </DropdownMenuItem>
        </>
      ) : null}
      <DropdownMenuItem onClick={() => actions.onMove(file)}>
        <ArrowRightLeftIcon />
        Mover a…
      </DropdownMenuItem>
      {includeInlineEditable ? (
        <DropdownMenuItem onClick={() => actions.onReplace(file)}>
          <RefreshCwIcon />
          Reemplazar
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuSeparator />
      <DropdownMenuItem
        variant="destructive"
        onClick={() => actions.onDelete(file)}
      >
        <Trash2Icon />
        Eliminar
      </DropdownMenuItem>
    </>
  );
}
