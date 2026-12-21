"use client";

import { useRef, useState } from "react";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useUploadKnowledgeFile } from "@/lib/queries";
import type { KnowledgeVisibility } from "@/lib/types";
import { cn } from "@/lib/utils";
import { rowMotion } from "./row-motion";

type UploadStatus = {
  id: number;
  name: string;
  /** Folder path, or null for the root. */
  place: string | null;
  state: "uploading" | "done" | "error";
  message?: string;
};

/** Where picked or dropped files go: a folder (with its path for the status rows) or the root. */
export type UploadTarget = {
  folderId: string | null;
  place: string | null;
  visibility?: KnowledgeVisibility;
  includeInPrompt?: boolean;
};

const ROOT: UploadTarget = { folderId: null, place: null };

let nextId = 0;

export type UploadQueue = ReturnType<typeof useUploadQueue>;

/** Uploads picked or dropped files into a folder and keeps the last few outcomes on screen. */
export function useUploadQueue(
  accept: string[],
  defaultVisibility: KnowledgeVisibility = "internal",
  defaultIncludeInPrompt?: boolean,
  onUploaded?: (target: UploadTarget) => void,
) {
  const input = useRef<HTMLInputElement>(null);
  const pickTarget = useRef<UploadTarget>(ROOT);
  const upload = useUploadKnowledgeFile();
  const [statuses, setStatuses] = useState<UploadStatus[]>([]);

  const update = (id: number, patch: Partial<UploadStatus>) =>
    setStatuses((current) =>
      current.map((status) =>
        status.id === id ? { ...status, ...patch } : status,
      ),
    );

  async function uploadAll(files: File[], target: UploadTarget = ROOT) {
    const queued = files.map((file) => ({
      id: nextId++,
      name: file.name,
      place: target.place,
      state: "uploading" as const,
    }));
    setStatuses((current) => [...queued, ...current].slice(0, 12));
    // One at a time, so each upload is checked against the space the previous ones used.
    for (const [index, file] of files.entries()) {
      const id = queued[index]!.id;
      const isImage = file.type.startsWith("image/");
      const visibility: KnowledgeVisibility = isImage
        ? "public"
        : (target.visibility ?? defaultVisibility);
      const includeInPrompt = isImage
        ? undefined
        : visibility === "public"
          ? (target.includeInPrompt ?? defaultIncludeInPrompt)
          : undefined;
      try {
        const result = await upload.mutateAsync({
          file,
          folderId: target.folderId,
          visibility,
          includeInPrompt,
        });
        update(id, {
          state: "done",
          message: result.replaced ? "Versión anterior reemplazada" : "Subido",
        });
        onUploaded?.(target);
      } catch (error) {
        update(id, {
          state: "error",
          message: error instanceof Error ? error.message : "No se pudo subir",
        });
      }
    }
  }

  return {
    statuses,
    uploadAll,
    pick: (target: UploadTarget = ROOT) => {
      pickTarget.current = target;
      input.current?.click();
    },
    dismiss: (id: number) =>
      setStatuses((current) => current.filter((item) => item.id !== id)),
    input: (
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={accept.join(",")}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          if (files.length > 0) void uploadAll(files, pickTarget.current);
        }}
      />
    ),
  };
}

export function EmptyDropzone({ queue }: { queue: UploadQueue }) {
  return (
    <button
      type="button"
      onClick={() => queue.pick()}
      className="m-3 flex w-[calc(100%-1.5rem)] flex-col items-center gap-3 rounded-xl border-2 border-dashed border-muted-foreground/25 px-6 py-12 text-center transition-colors outline-none hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/40"
    >
      <span className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
        <UploadIcon className="size-4" />
      </span>
      <span className="flex flex-col gap-1">
        <span className="text-sm font-medium">
          Sube los documentos del asistente
        </span>
        <span className="text-[13px] text-muted-foreground">
          Arrastra archivos aquí o haz clic para seleccionarlos. PDF, Word,
          Excel, PowerPoint, CSV, texto, Markdown o imágenes (JPG, PNG, WebP).
        </span>
      </span>
    </button>
  );
}

/** The list unmounts when empty so the card's dividers stay single; it shrinks out first. */
export function UploadRows({
  queue,
  compact = false,
}: {
  queue: UploadQueue;
  compact?: boolean;
}) {
  return (
    <AnimatePresence initial={false}>
      {queue.statuses.length > 0 ? (
        <motion.ul
          key="uploads"
          {...rowMotion}
          layout={false}
          className={cn(
            "divide-y divide-border/70 overflow-hidden",
            compact && "shrink-0 border-b border-border/70 bg-muted/25",
          )}
        >
          <AnimatePresence initial={false}>
            {queue.statuses.map((status) => (
              <motion.li
                key={status.id}
                {...rowMotion}
                className="overflow-hidden"
              >
                <div
                  className={cn(
                    "flex items-center",
                    compact ? "gap-2 px-3 py-2" : "gap-3 px-5 py-2.5",
                  )}
                >
                  <span
                    className={cn(
                      "flex shrink-0 items-center justify-center",
                      compact ? "size-5" : "size-9",
                    )}
                  >
                    {status.state === "uploading" ? (
                      <Spinner className="size-4 text-muted-foreground" />
                    ) : status.state === "done" ? (
                      <CircleCheckIcon className="size-4 text-emerald-600" />
                    ) : (
                      <CircleAlertIcon className="size-4 text-destructive" />
                    )}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span
                      className={cn(
                        "truncate font-medium",
                        compact ? "text-xs" : "text-sm",
                      )}
                    >
                      {status.name}
                    </span>
                    <span
                      className={cn(
                        compact ? "text-[11px]" : "text-xs",
                        status.state === "error"
                          ? "text-destructive"
                          : "text-muted-foreground",
                      )}
                    >
                      {status.state === "uploading"
                        ? "Subiendo…"
                        : status.message}
                      {status.place && status.state !== "error"
                        ? ` · en ${status.place}`
                        : ""}
                    </span>
                  </span>
                  {status.state !== "uploading" ? (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="Quitar de la lista"
                      onClick={() => queue.dismiss(status.id)}
                    >
                      <XIcon />
                    </Button>
                  ) : null}
                </div>
              </motion.li>
            ))}
          </AnimatePresence>
        </motion.ul>
      ) : null}
    </AnimatePresence>
  );
}
