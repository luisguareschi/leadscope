"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/panel";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { formatNumber } from "@/lib/format";
import {
  buildKnowledgeTree,
  placeLabel,
  type KnowledgeTree,
} from "@/lib/knowledge-tree";
import {
  useCreateKnowledgeFolder,
  useDeleteKnowledgeFile,
  useDeleteKnowledgeFolder,
  useFetchBlob,
  useUpdateKnowledgeFile,
  useUpdateKnowledgeFolder,
  useUploadKnowledgeFile,
} from "@/lib/queries";
import type {
  KnowledgeFile,
  KnowledgeFolder,
  KnowledgeList,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { DescriptionDialog } from "./description-dialog";
import { KnowledgeEmptyPane } from "./knowledge-empty-pane";
import { KnowledgeFileViewerPane } from "./knowledge-file-viewer-pane";
import type {
  CreateKnowledgeKind,
  KnowledgeFileActions,
  KnowledgeSelection,
  UploadMode,
} from "./knowledge-shared";
import {
  KnowledgeTreeRail,
  type KnowledgeTreeRailHandle,
} from "./knowledge-tree-rail";
import { MarkdownDocumentPane } from "./markdown-document-pane";
import { MoveDialog, type MoveRequest } from "./move-dialog";
import { NameDialog, splitExtension, type NameRequest } from "./name-dialog";
import { spreadsheetCapabilities } from "./spreadsheet-model";
import { useUploadQueue } from "./upload-dropzone";

const SpreadsheetDocumentPane = dynamic(
  () =>
    import("./spreadsheet-document-pane").then(
      (mod) => mod.SpreadsheetDocumentPane,
    ),
  {
    ssr: false,
    loading: () => (
      <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2 border-b border-border/70 pb-3">
          <Skeleton className="h-5 w-48 rounded-md" />
          <Skeleton className="h-8 w-24 rounded-full" />
        </div>
        <Skeleton className="h-8 w-full rounded-md" />
        <Skeleton className="min-h-0 w-full flex-1 rounded-lg" />
      </div>
    ),
  },
);

function initialSelectionFromUrl(files: KnowledgeFile[]): KnowledgeSelection {
  if (typeof window === "undefined") return { kind: "empty" };
  const fileId = new URLSearchParams(window.location.search).get("file");
  if (fileId && files.some((file) => file.id === fileId)) {
    return { kind: "file", fileId };
  }
  return { kind: "empty" };
}

function sameSelection(a: KnowledgeSelection, b: KnowledgeSelection): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "file" && b.kind === "file") return a.fileId === b.fileId;
  if (a.kind === "new-markdown" && b.kind === "new-markdown") {
    return a.folderId === b.folderId;
  }
  if (a.kind === "new-spreadsheet" && b.kind === "new-spreadsheet") {
    return a.format === b.format && a.folderId === b.folderId;
  }
  return true;
}

export function KnowledgeWorkspace({ data }: { data: KnowledgeList }) {
  const tree = useMemo(
    () => buildKnowledgeTree(data.folders, data.files),
    [data.folders, data.files],
  );
  const railRef = useRef<KnowledgeTreeRailHandle>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const dirtyRef = useRef(false);
  const savingRef = useRef(false);

  const [uploadMode, setUploadMode] = useState<UploadMode>("internal");
  const [selection, setSelection] = useState<KnowledgeSelection>(() =>
    initialSelectionFromUrl(data.files),
  );
  const [createSession, setCreateSession] = useState(0);
  const [pendingSelection, setPendingSelection] =
    useState<KnowledgeSelection | null>(null);

  const [nameRequest, setNameRequest] = useState<NameRequest | null>(null);
  const [moveRequest, setMoveRequest] = useState<MoveRequest | null>(null);
  const [deletingFile, setDeletingFile] = useState<KnowledgeFile | null>(null);
  const [deletingFolder, setDeletingFolder] = useState<KnowledgeFolder | null>(
    null,
  );
  const [replacing, setReplacing] = useState<KnowledgeFile | null>(null);
  const [describing, setDescribing] = useState<KnowledgeFile | null>(null);

  const accept = data.acceptedExtensions;
  const queue = useUploadQueue(
    accept,
    uploadMode === "internal" ? "internal" : "public",
    uploadMode === "attach_only" ? false : true,
  );

  const createFolder = useCreateKnowledgeFolder();
  const updateFolder = useUpdateKnowledgeFolder();
  const removeFolder = useDeleteKnowledgeFolder();
  const updateFile = useUpdateKnowledgeFile();
  const removeFile = useDeleteKnowledgeFile();
  const upload = useUploadKnowledgeFile();
  const fetchBlob = useFetchBlob();

  const activeFile =
    selection.kind === "file"
      ? (data.files.find((file) => file.id === selection.fileId) ?? null)
      : null;

  const activeSpreadsheetCapabilities = activeFile
    ? spreadsheetCapabilities(activeFile)
    : null;

  const effectiveSelection = useMemo<KnowledgeSelection>(() => {
    if (selection.kind === "file" && !activeFile) return { kind: "empty" };
    if (
      selection.kind === "new-markdown" &&
      selection.folderId &&
      !tree.folders.has(selection.folderId)
    ) {
      return { kind: "new-markdown", folderId: null };
    }
    if (
      selection.kind === "new-spreadsheet" &&
      selection.folderId &&
      !tree.folders.has(selection.folderId)
    ) {
      return {
        kind: "new-spreadsheet",
        format: selection.format,
        folderId: null,
      };
    }
    return selection;
  }, [selection, activeFile, tree]);

  // Keep `?file=<id>` in sync with the active file without adding browser history entries.
  useEffect(() => {
    const url = new URL(window.location.href);
    const currentParam = url.searchParams.get("file");
    const desiredParam =
      effectiveSelection.kind === "file" ? effectiveSelection.fileId : null;
    if (currentParam === desiredParam) return;
    if (desiredParam) url.searchParams.set("file", desiredParam);
    else url.searchParams.delete("file");
    const next = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(null, "", next);
  }, [effectiveSelection]);

  const setDirty = useCallback((dirty: boolean) => {
    dirtyRef.current = dirty;
  }, []);

  const setSaving = useCallback((saving: boolean) => {
    savingRef.current = saving;
  }, []);

  const applySelection = useCallback((next: KnowledgeSelection) => {
    dirtyRef.current = false;
    savingRef.current = false;
    setPendingSelection(null);
    if (next.kind === "new-markdown" || next.kind === "new-spreadsheet") {
      setCreateSession((current) => current + 1);
    }
    setSelection(next);
  }, []);

  const navigate = useCallback(
    (next: KnowledgeSelection) => {
      if (savingRef.current) return;
      if (sameSelection(effectiveSelection, next)) return;
      if (dirtyRef.current) {
        setPendingSelection(next);
        return;
      }
      applySelection(next);
    },
    [effectiveSelection, applySelection],
  );

  const downloadFile = async (file: KnowledgeFile) => {
    try {
      const blob = await fetchBlob(
        `/internal/knowledge/files/${file.id}/download?v=${encodeURIComponent(file.updatedAt)}`,
      );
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
    }
  };

  const toggleVisibility = (file: KnowledgeFile) => {
    const next = file.visibility === "public" ? "internal" : "public";
    updateFile.mutate(
      { id: file.id, visibility: next },
      {
        onSuccess: () =>
          toast.success(
            next === "public"
              ? `"${file.name}" ahora es público y se puede enviar a leads.`
              : `"${file.name}" ahora es interno (solo conocimiento).`,
          ),
        onError: (error) => toast.error(error.message),
      },
    );
  };

  const toggleIncludeInPrompt = (file: KnowledgeFile) => {
    const next = !file.includeInPrompt;
    updateFile.mutate(
      { id: file.id, includeInPrompt: next },
      {
        onSuccess: () =>
          toast.success(
            next
              ? `"${file.name}" volvió al conocimiento del asistente.`
              : `"${file.name}" quedó solo como adjuntable (no entra al conocimiento).`,
          ),
        onError: (error) => toast.error(error.message),
      },
    );
  };

  const askNewFolder = (parentId: string | null) =>
    setNameRequest({
      title: "Nueva carpeta",
      description: parentId
        ? `Dentro de ${placeLabel(tree, parentId)}.`
        : "En la raíz de Conocimiento.",
      label: "Nombre",
      initial: "",
      placeholder: "Ej.: Catálogo",
      submitLabel: "Crear carpeta",
      onSubmit: async (name) => {
        await createFolder.mutateAsync({ name, parentId });
        railRef.current?.openPath(parentId);
        toast.success(`Carpeta "${name}" creada.`);
      },
    });

  const askRenameFolder = (folder: KnowledgeFolder) =>
    setNameRequest({
      title: "Renombrar carpeta",
      label: "Nombre",
      initial: folder.name,
      submitLabel: "Guardar",
      onSubmit: async (name) => {
        await updateFolder.mutateAsync({ id: folder.id, name });
        toast.success("Carpeta renombrada.");
      },
    });

  const askRenameFile = (file: KnowledgeFile) => {
    const [base, extension] = splitExtension(file.name);
    setNameRequest({
      title: "Renombrar archivo",
      description: "La extensión se mantiene.",
      label: "Nombre",
      initial: base,
      extension,
      submitLabel: "Guardar",
      onSubmit: async (name) => {
        await updateFile.mutateAsync({ id: file.id, name });
        toast.success("Archivo renombrado.");
      },
    });
  };

  const saveDescription = async (
    file: KnowledgeFile,
    description: string | null,
  ) => {
    await updateFile.mutateAsync({ id: file.id, description });
    toast.success(
      description ? "Descripción actualizada." : "Descripción eliminada.",
    );
  };

  const move = async (request: MoveRequest, to: string | null) => {
    if (to === request.from) return;
    try {
      if (request.kind === "file") {
        await updateFile.mutateAsync({ id: request.id, folderId: to });
      } else {
        await updateFolder.mutateAsync({ id: request.id, parentId: to });
      }
      railRef.current?.openPath(to);
      toast.success(`Movido a ${placeLabel(tree, to)}.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo mover.");
      throw error;
    }
  };

  const deleteFolder = (folder: KnowledgeFolder) => {
    removeFolder.mutate(folder.id, {
      onSuccess: (result) => {
        if (
          activeFile &&
          activeFile.folderId &&
          tree.isSameOrInside(folder.id, activeFile.folderId)
        ) {
          applySelection({ kind: "empty" });
        } else if (
          selection.kind === "new-markdown" &&
          selection.folderId &&
          tree.isSameOrInside(folder.id, selection.folderId)
        ) {
          setSelection({ kind: "new-markdown", folderId: null });
        } else if (
          selection.kind === "new-spreadsheet" &&
          selection.folderId &&
          tree.isSameOrInside(folder.id, selection.folderId)
        ) {
          setSelection({
            kind: "new-spreadsheet",
            format: selection.format,
            folderId: null,
          });
        }
        toast.success(
          result.deletedFiles > 0
            ? `Carpeta "${folder.name}" eliminada junto con ${result.deletedFiles} ${result.deletedFiles === 1 ? "archivo" : "archivos"}.`
            : `Carpeta "${folder.name}" eliminada.`,
        );
        setDeletingFolder(null);
      },
      onError: (error) => toast.error(error.message),
    });
  };

  const fileActions: KnowledgeFileActions = {
    onDownload: (file) => void downloadFile(file),
    onToggleVisibility: toggleVisibility,
    onToggleIncludeInPrompt: toggleIncludeInPrompt,
    onRename: askRenameFile,
    onEditDescription: setDescribing,
    onMove: (file) =>
      setMoveRequest({
        kind: "file",
        id: file.id,
        name: file.name,
        from: file.folderId,
      }),
    onReplace: (file) => {
      setReplacing(file);
      replaceInput.current?.click();
    },
    onDelete: setDeletingFile,
  };

  const handleCreateFile = (
    kind: CreateKnowledgeKind,
    folderId: string | null,
  ) => {
    if (kind === "md") {
      navigate({ kind: "new-markdown", folderId });
    } else {
      navigate({ kind: "new-spreadsheet", format: kind, folderId });
    }
  };

  const handleCreatedDocument = useCallback(
    (created: KnowledgeFile) => {
      railRef.current?.openPath(created.folderId);
      applySelection({ kind: "file", fileId: created.id });
    },
    [applySelection],
  );

  return (
    <>
      <Panel className="flex min-h-0 flex-1 divide-y-0 overflow-hidden">
        <KnowledgeTreeRail
          ref={railRef}
          data={data}
          tree={tree}
          selection={effectiveSelection}
          queue={queue}
          replacingFileId={upload.isPending ? (replacing?.id ?? null) : null}
          onSelectEmpty={() => navigate({ kind: "empty" })}
          onSelectFile={(fileId) => navigate({ kind: "file", fileId })}
          onCreateFile={handleCreateFile}
          onNewFolder={askNewFolder}
          onRenameFolder={askRenameFolder}
          onMoveFolder={setMoveRequest}
          onDeleteFolder={(folder) => {
            const stats = tree.stats(folder.id);
            if (stats.files === 0 && stats.folders === 0) {
              deleteFolder(folder);
            } else {
              setDeletingFolder(folder);
            }
          }}
          onMoveDrop={move}
          fileActions={fileActions}
        />

        <div
          className={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
            effectiveSelection.kind === "empty" && "max-lg:hidden",
          )}
        >
          {effectiveSelection.kind === "empty" ? (
            <KnowledgeEmptyPane
              filesCount={data.files.length}
              usage={data.usage}
              uploadMode={uploadMode}
              onUploadModeChange={setUploadMode}
              queue={queue}
              onCreateFile={(kind) => handleCreateFile(kind, null)}
            />
          ) : effectiveSelection.kind === "new-markdown" ? (
            <MarkdownDocumentPane
              key={`create:${createSession}`}
              request={{
                mode: "create",
                folderId: effectiveSelection.folderId,
              }}
              tree={tree}
              usage={data.usage}
              fileActions={fileActions}
              onDirtyChange={setDirty}
              onSavingChange={setSaving}
              onCreated={handleCreatedDocument}
              onRequestClose={() => navigate({ kind: "empty" })}
              onDiscardClose={() => applySelection({ kind: "empty" })}
            />
          ) : effectiveSelection.kind === "new-spreadsheet" ? (
            <SpreadsheetDocumentPane
              key={`create-sheet:${effectiveSelection.format}:${createSession}`}
              request={{
                mode: "create",
                format: effectiveSelection.format,
                folderId: effectiveSelection.folderId,
              }}
              maxFileBytes={data.usage.maxFileBytes}
              tree={tree}
              fileActions={fileActions}
              onDirtyChange={setDirty}
              onSavingChange={setSaving}
              onCreated={handleCreatedDocument}
              onRequestClose={() => navigate({ kind: "empty" })}
              onDiscardClose={() => applySelection({ kind: "empty" })}
            />
          ) : activeFile?.format === "md" ? (
            <MarkdownDocumentPane
              key={`edit:${activeFile.id}`}
              request={{ mode: "edit", file: activeFile }}
              tree={tree}
              usage={data.usage}
              fileActions={fileActions}
              onDirtyChange={setDirty}
              onSavingChange={setSaving}
              onCreated={handleCreatedDocument}
              onRequestClose={() => navigate({ kind: "empty" })}
              onDiscardClose={() => applySelection({ kind: "empty" })}
            />
          ) : activeFile && activeSpreadsheetCapabilities ? (
            <SpreadsheetDocumentPane
              key={`sheet:${activeFile.id}`}
              request={{
                mode: "edit",
                file: activeFile,
                capabilities: activeSpreadsheetCapabilities,
              }}
              maxFileBytes={data.usage.maxFileBytes}
              tree={tree}
              fileActions={fileActions}
              onDirtyChange={setDirty}
              onSavingChange={setSaving}
              onCreated={handleCreatedDocument}
              onRequestClose={() => navigate({ kind: "empty" })}
              onDiscardClose={() => applySelection({ kind: "empty" })}
            />
          ) : activeFile ? (
            <KnowledgeFileViewerPane
              key={`view:${activeFile.id}:${activeFile.updatedAt}`}
              file={activeFile}
              tree={tree}
              fileActions={fileActions}
              onClose={() => navigate({ kind: "empty" })}
            />
          ) : null}
        </div>
      </Panel>

      {queue.input}

      <input
        ref={replaceInput}
        type="file"
        hidden
        accept={accept.join(",")}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          const current = replacing;
          if (!file || !current) return;
          upload.mutate(
            { file, replaceId: current.id },
            {
              onSuccess: () => toast.success(`"${current.name}" reemplazado.`),
              onError: (error) => toast.error(error.message),
              onSettled: () => setReplacing(null),
            },
          );
        }}
      />

      <NameDialog request={nameRequest} onClose={() => setNameRequest(null)} />
      <DescriptionDialog
        file={describing}
        onSubmit={saveDescription}
        onClose={() => setDescribing(null)}
      />
      <MoveDialog
        tree={tree}
        request={moveRequest}
        onMove={move}
        onClose={() => setMoveRequest(null)}
      />

      {/* Discard unsaved changes guard */}
      <AlertDialog
        open={pendingSelection !== null}
        onOpenChange={(open) => {
          if (!open) setPendingSelection(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Descartar los cambios?</AlertDialogTitle>
            <AlertDialogDescription>
              Tienes cambios sin guardar en este archivo. Si sales ahora, se
              perderán.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Seguir editando</AlertDialogCancel>
            <Button
              variant="destructive"
              onClick={() => {
                if (pendingSelection) applySelection(pendingSelection);
              }}
            >
              Descartar
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete file confirmation */}
      <AlertDialog
        open={deletingFile !== null}
        onOpenChange={(open) => !open && setDeletingFile(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              ¿Eliminar &quot;{deletingFile?.name}&quot;?
            </AlertDialogTitle>
            <AlertDialogDescription>
              El asistente dejará de usar este archivo.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={removeFile.isPending}
              onClick={() => {
                const current = deletingFile;
                if (!current) return;
                removeFile.mutate(current.id, {
                  onSuccess: () => {
                    if (
                      selection.kind === "file" &&
                      selection.fileId === current.id
                    ) {
                      applySelection({ kind: "empty" });
                    }
                    toast.success("Archivo eliminado.");
                    setDeletingFile(null);
                  },
                  onError: (error) => toast.error(error.message),
                });
              }}
            >
              {removeFile.isPending ? <Spinner /> : null}
              Eliminar
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <DeleteFolderDialog
        tree={tree}
        folder={deletingFolder}
        pending={removeFolder.isPending}
        onConfirm={deleteFolder}
        onClose={() => setDeletingFolder(null)}
      />
    </>
  );
}

function DeleteFolderDialog({
  tree,
  folder,
  pending,
  onConfirm,
  onClose,
}: {
  tree: KnowledgeTree;
  folder: KnowledgeFolder | null;
  pending: boolean;
  onConfirm: (folder: KnowledgeFolder) => void;
  onClose: () => void;
}) {
  const stats = folder ? tree.stats(folder.id) : null;
  const files = stats?.files ?? 0;
  const filesLabel = `${formatNumber(files)} ${files === 1 ? "archivo" : "archivos"}`;
  return (
    <AlertDialog
      open={folder !== null}
      onOpenChange={(open) => !open && onClose()}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            ¿Eliminar la carpeta &quot;{folder?.name}&quot;?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {stats && files > 0 ? (
              <>
                Contiene{" "}
                <strong className="text-foreground">{filesLabel}</strong>
                {stats.folders > 0
                  ? ` en ${stats.folders === 1 ? "1 subcarpeta" : `${stats.folders} subcarpetas`}`
                  : ""}
                . Se eliminarán junto con la carpeta y esta acción no se puede
                deshacer.
              </>
            ) : (
              <>
                Solo contiene{" "}
                {stats?.folders === 1
                  ? "una subcarpeta vacía"
                  : `${stats?.folders ?? 0} subcarpetas vacías`}
                , que también se eliminarán.
              </>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancelar</AlertDialogCancel>
          <Button
            variant="destructive"
            disabled={pending}
            onClick={() => folder && onConfirm(folder)}
          >
            {pending ? <Spinner /> : null}
            {files > 0
              ? `Eliminar carpeta y ${filesLabel}`
              : "Eliminar carpeta"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
