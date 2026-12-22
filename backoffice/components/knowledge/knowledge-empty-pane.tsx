"use client";

import { useState, type DragEvent } from "react";
import {
  ChevronDownIcon,
  FilePlus2Icon,
  FileTextIcon,
  GlobeIcon,
  LockIcon,
  PaperclipIcon,
  UploadIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatBytes, formatNumber } from "@/lib/format";
import type { KnowledgeList } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  NewKnowledgeFileMenuItems,
  type CreateKnowledgeKind,
  type UploadMode,
} from "./knowledge-shared";
import type { UploadQueue } from "./upload-dropzone";

export function KnowledgeEmptyPane({
  filesCount,
  usage,
  uploadMode,
  onUploadModeChange,
  queue,
  onCreateFile,
}: {
  filesCount: number;
  usage: KnowledgeList["usage"];
  uploadMode: UploadMode;
  onUploadModeChange: (mode: UploadMode) => void;
  queue: UploadQueue;
  onCreateFile: (kind: CreateKnowledgeKind) => void;
}) {
  const [draggingFiles, setDraggingFiles] = useState(false);

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    if (!draggingFiles) setDraggingFiles(true);
  };

  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setDraggingFiles(false);
    }
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    setDraggingFiles(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length > 0) void queue.uploadAll(files);
  };

  return (
    <div
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={cn(
        "flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-10 text-center transition-colors",
        draggingFiles && "bg-primary/5 ring-2 ring-primary ring-inset",
      )}
    >
      <span
        className={cn(
          "flex size-12 items-center justify-center rounded-full border transition-colors",
          draggingFiles
            ? "border-primary/40 bg-primary/10 text-primary"
            : "border-border/60 bg-muted/70 text-muted-foreground",
        )}
      >
        {draggingFiles ? (
          <UploadIcon className="size-5" />
        ) : (
          <FileTextIcon className="size-5" />
        )}
      </span>

      <h2 className="mt-4 font-heading text-lg font-semibold tracking-tight text-foreground">
        {draggingFiles
          ? "Suelta los archivos para subirlos"
          : filesCount > 0
            ? "Elige un archivo para abrirlo"
            : "Agrega el conocimiento del asistente"}
      </h2>

      <p className="mt-1.5 max-w-md text-sm text-pretty text-muted-foreground">
        O arrastra documentos aquí para subirlos al conocimiento del asistente.
      </p>

      <div className="mt-6">
        <Tabs
          value={uploadMode}
          onValueChange={(value) => {
            if (
              value === "internal" ||
              value === "public" ||
              value === "attach_only"
            ) {
              onUploadModeChange(value);
            }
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
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button type="button" />}>
            <FilePlus2Icon />
            Nuevo archivo
            <ChevronDownIcon className="size-3.5 opacity-80" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-60">
            <NewKnowledgeFileMenuItems onSelect={onCreateFile} />
          </DropdownMenuContent>
        </DropdownMenu>
        <Button type="button" variant="outline" onClick={() => queue.pick()}>
          <UploadIcon />
          Subir archivos
        </Button>
      </div>

      <p className="mt-6 max-w-md text-xs leading-relaxed text-pretty text-muted-foreground">
        PDF, Word, Excel, PowerPoint, CSV, texto, Markdown o imágenes · Máx.{" "}
        {formatNumber(usage.maxCharsPerFile)} caracteres y{" "}
        {formatBytes(usage.maxFileBytes)} por archivo.
      </p>
    </div>
  );
}
