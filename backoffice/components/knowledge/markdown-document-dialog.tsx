"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { toast } from "sonner";
import { cn } from "cn";
import {
  MarkdownEditorSurface,
  useMarkdownEditorMode,
} from "@/components/markdown/markdown-editor";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { ApiError } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { placeLabel, type KnowledgeTree } from "@/lib/knowledge-tree";
import {
  useCreateKnowledgeDocument,
  useKnowledgeFileText,
  useUpdateKnowledgeDocument,
} from "@/lib/queries";
import type { KnowledgeFile, KnowledgeList } from "@/lib/types";
import { DESCRIPTION_MAX_LENGTH } from "./description-dialog";
import { splitExtension } from "./name-dialog";

export type MarkdownDocumentRequest =
  | { mode: "create"; folderId: string | null }
  | { mode: "edit"; file: KnowledgeFile };

/** Strips any trailing `.md`/`.markdown` the user typed so we never save `Notas.md.md`. */
function normalizeDocumentName(raw: string, extension: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const stripped = trimmed.replace(/\.(?:md|markdown)$/i, "").trim();
  if (!stripped) return "";
  return `${stripped}${extension}`;
}

function folderDescription(tree: KnowledgeTree, folderId: string | null) {
  return folderId
    ? `En ${placeLabel(tree, folderId)}`
    : "En la raíz de Conocimiento";
}

export function MarkdownDocumentDialog({
  request,
  tree,
  usage,
  onCreated,
  onClose,
}: {
  request: MarkdownDocumentRequest | null;
  tree: KnowledgeTree;
  usage: KnowledgeList["usage"];
  onCreated?: (folderId: string | null) => void;
  onClose: () => void;
}) {
  const dirtyRef = useRef(false);
  const savingRef = useRef(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [portalContainer, setPortalContainer] = useState<HTMLDivElement | null>(
    null,
  );

  const setDirty = useCallback((dirty: boolean) => {
    dirtyRef.current = dirty;
  }, []);

  const setSaving = useCallback((saving: boolean) => {
    savingRef.current = saving;
  }, []);

  const finishClose = useCallback(() => {
    dirtyRef.current = false;
    savingRef.current = false;
    setConfirmDiscard(false);
    onClose();
  }, [onClose]);

  const requestClose = useCallback(() => {
    if (savingRef.current) return;
    if (dirtyRef.current) {
      setConfirmDiscard(true);
      return;
    }
    finishClose();
  }, [finishClose]);

  const dialogKey =
    request === null
      ? "closed"
      : request.mode === "create"
        ? `create:${request.folderId ?? "root"}`
        : `edit:${request.file.id}:${request.file.updatedAt}`;

  return (
    <>
      <Dialog
        mobileVariant="dialog"
        open={request !== null}
        onOpenChange={(open) => {
          if (!open) requestClose();
        }}
      >
        <DialogContent className="flex max-h-[calc(100dvh-2rem-var(--safe-top)-var(--safe-bottom))] flex-col gap-4 overflow-y-auto sm:max-w-4xl">
          {request?.mode === "create" ? (
            <MarkdownDocumentForm
              key={dialogKey}
              request={request}
              initialContent=""
              tree={tree}
              usage={usage}
              portalContainer={portalContainer}
              onDirtyChange={setDirty}
              onSavingChange={setSaving}
              onCreated={onCreated}
              onRequestClose={requestClose}
              onForceClose={finishClose}
            />
          ) : request?.mode === "edit" ? (
            <EditMarkdownDocumentLoader
              key={dialogKey}
              request={request}
              tree={tree}
              usage={usage}
              portalContainer={portalContainer}
              onDirtyChange={setDirty}
              onSavingChange={setSaving}
              onRequestClose={requestClose}
              onForceClose={finishClose}
            />
          ) : null}
          <div ref={setPortalContainer} />
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Descartar los cambios?</AlertDialogTitle>
            <AlertDialogDescription>
              Tienes cambios sin guardar en este documento. Si sales ahora, se
              perderán.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Seguir editando</AlertDialogCancel>
            <Button variant="destructive" onClick={finishClose}>
              Descartar
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function EditMarkdownDocumentLoader({
  request,
  tree,
  usage,
  portalContainer,
  onDirtyChange,
  onSavingChange,
  onRequestClose,
  onForceClose,
}: {
  request: Extract<MarkdownDocumentRequest, { mode: "edit" }>;
  tree: KnowledgeTree;
  usage: KnowledgeList["usage"];
  portalContainer: HTMLDivElement | null;
  onDirtyChange: (dirty: boolean) => void;
  onSavingChange: (saving: boolean) => void;
  onRequestClose: () => void;
  onForceClose: () => void;
}) {
  const { file } = request;
  const textQuery = useKnowledgeFileText(file.id);

  if (textQuery.data) {
    return (
      <MarkdownDocumentForm
        request={request}
        initialContent={textQuery.data.file.text}
        tree={tree}
        usage={usage}
        portalContainer={portalContainer}
        onDirtyChange={onDirtyChange}
        onSavingChange={onSavingChange}
        onRequestClose={onRequestClose}
        onForceClose={onForceClose}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>Editar documento</DialogTitle>
        <DialogDescription>
          {folderDescription(tree, file.folderId)}
        </DialogDescription>
      </DialogHeader>

      {textQuery.isError ? (
        <Alert variant="destructive">
          <AlertTitle>No se pudo cargar el documento</AlertTitle>
          <AlertDescription>{textQuery.error.message}</AlertDescription>
        </Alert>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Skeleton className="h-10 w-full rounded-lg" />
            <Skeleton className="h-10 w-full rounded-lg" />
          </div>
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onForceClose}>
          Cancelar
        </Button>
        {textQuery.isError ? (
          <Button
            type="button"
            onClick={() => void textQuery.refetch()}
            disabled={textQuery.isFetching}
          >
            {textQuery.isFetching ? <Spinner /> : null}
            Reintentar
          </Button>
        ) : null}
      </DialogFooter>
    </div>
  );
}

function MarkdownDocumentForm({
  request,
  initialContent,
  tree,
  usage,
  portalContainer,
  onDirtyChange,
  onSavingChange,
  onCreated,
  onRequestClose,
  onForceClose,
}: {
  request: MarkdownDocumentRequest;
  initialContent: string;
  tree: KnowledgeTree;
  usage: KnowledgeList["usage"];
  portalContainer: HTMLDivElement | null;
  onDirtyChange: (dirty: boolean) => void;
  onSavingChange: (saving: boolean) => void;
  onCreated?: (folderId: string | null) => void;
  onRequestClose: () => void;
  onForceClose: () => void;
}) {
  const isCreate = request.mode === "create";
  const file = request.mode === "edit" ? request.file : null;
  const [initialBase, rawExt] = file ? splitExtension(file.name) : ["", ".md"];
  const extension = rawExt || ".md";

  const [nameInput, setNameInput] = useState(initialBase);
  const [descriptionInput, setDescriptionInput] = useState(
    file?.description ?? "",
  );
  const [content, setContent] = useState(initialContent);
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);

  const [mode, changeMode] = useMarkdownEditorMode();
  const createDoc = useCreateKnowledgeDocument();
  const updateDoc = useUpdateKnowledgeDocument();
  const saving = createDoc.isPending || updateDoc.isPending;

  const fullName = normalizeDocumentName(nameInput, extension);
  const trimmedDescription = descriptionInput.trim();
  const trimmedContent = content.trim();
  const charCount = trimmedContent.length;

  const countsTowardLimit = isCreate || Boolean(file?.includeInPrompt);
  const availableCompanyBudget = isCreate
    ? Math.max(0, usage.maxCharsTotal - usage.usedChars)
    : Math.max(
        0,
        usage.maxCharsTotal -
          usage.usedChars +
          (file?.includeInPrompt ? file.charCount : 0),
      );
  const overFileLimit = countsTowardLimit && charCount > usage.maxCharsPerFile;
  const overCompanyLimit =
    countsTowardLimit && charCount > availableCompanyBudget;
  const overLimit = overFileLimit || overCompanyLimit;

  const dirty = isCreate
    ? nameInput.trim() !== "" ||
      trimmedDescription !== "" ||
      trimmedContent !== ""
    : fullName !== (file?.name ?? "") ||
      trimmedDescription !== (file?.description ?? "").trim() ||
      trimmedContent !== initialContent.trim();

  const canSubmit =
    !saving &&
    Boolean(fullName) &&
    Boolean(trimmedContent) &&
    !overLimit &&
    (isCreate || dirty);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    onSavingChange(saving);
  }, [saving, onSavingChange]);

  useEffect(() => {
    return () => {
      onDirtyChange(false);
      onSavingChange(false);
    };
  }, [onDirtyChange, onSavingChange]);

  const submitDocument = async () => {
    if (!canSubmit) return;
    setError(null);
    setNameError(null);
    try {
      if (request.mode === "create") {
        const result = await createDoc.mutateAsync({
          name: fullName,
          content,
          folderId: request.folderId,
          ...(trimmedDescription ? { description: trimmedDescription } : {}),
        });
        onCreated?.(request.folderId);
        toast.success(`Documento "${result.file.name}" creado.`);
        onForceClose();
      } else {
        const existingDescription = (request.file.description ?? "").trim();
        await updateDoc.mutateAsync({
          id: request.file.id,
          content,
          ...(fullName !== request.file.name ? { name: fullName } : {}),
          ...(trimmedDescription !== existingDescription
            ? { description: trimmedDescription || null }
            : {}),
        });
        toast.success("Documento actualizado.");
        onForceClose();
      }
    } catch (cause) {
      if (cause instanceof ApiError) {
        const isNameError =
          Boolean(cause.fields?.name) ||
          cause.code === "name_taken" ||
          cause.code === "invalid_name";
        if (isNameError) {
          setNameError(cause.fields?.name ?? cause.message);
        }
        setError(
          cause.fields?.content ??
            cause.fields?.description ??
            (isNameError ? null : cause.message),
        );
      } else {
        setError(
          cause instanceof Error ? cause.message : "No se pudo guardar.",
        );
      }
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submitDocument();
  };

  const onFormKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (
      (event.metaKey || event.ctrlKey) &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === "s"
    ) {
      event.preventDefault();
      void submitDocument();
    }
  };

  const folderId = isCreate ? request.folderId : request.file.folderId;
  const attachOnly =
    file !== null &&
    file.visibility === "public" &&
    !file.includeInPrompt &&
    file.charCount > 0;

  const limitHint = overFileLimit
    ? `Supera el máximo de ${formatNumber(usage.maxCharsPerFile)} caracteres por archivo.`
    : overCompanyLimit
      ? `Supera el espacio disponible de la empresa (${formatNumber(availableCompanyBudget)} caracteres).`
      : null;

  const footerMessage =
    error ??
    limitHint ??
    (mode === "visual"
      ? "Escribe / para insertar títulos o listas."
      : "Formato Markdown compatible con el asistente.");

  return (
    <form
      onSubmit={onSubmit}
      onKeyDown={onFormKeyDown}
      className="flex flex-col gap-4"
    >
      <DialogHeader>
        <DialogTitle>
          {isCreate ? "Nuevo documento" : "Editar documento"}
        </DialogTitle>
        <DialogDescription>
          {folderDescription(tree, folderId)}
          {attachOnly
            ? " · Solo adjuntable (no consume caracteres del conocimiento)"
            : file?.visibility === "public"
              ? " · Público (enviable al lead)"
              : ""}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field data-invalid={nameError ? true : undefined}>
          <FieldLabel htmlFor="knowledge-doc-name">Nombre</FieldLabel>
          <InputGroup>
            <InputGroupInput
              id="knowledge-doc-name"
              autoFocus={isCreate}
              autoComplete="off"
              maxLength={200}
              value={nameInput}
              placeholder="Ej.: Notas comerciales"
              aria-invalid={nameError ? true : undefined}
              onChange={(event) => {
                setNameInput(event.target.value);
                setNameError(null);
                setError(null);
              }}
            />
            <InputGroupAddon align="inline-end">
              <InputGroupText>{extension}</InputGroupText>
            </InputGroupAddon>
          </InputGroup>
          {nameError ? <FieldError>{nameError}</FieldError> : null}
        </Field>

        <Field>
          <FieldLabel htmlFor="knowledge-doc-description">
            Descripción
          </FieldLabel>
          <Input
            id="knowledge-doc-description"
            autoComplete="off"
            maxLength={DESCRIPTION_MAX_LENGTH}
            value={descriptionInput}
            placeholder="Opcional: cuándo debe usar el asistente este documento"
            onChange={(event) => {
              setDescriptionInput(event.target.value);
              setError(null);
            }}
          />
        </Field>
      </div>

      <div
        className={cn(
          "overflow-hidden rounded-xl bg-card ring-1 ring-border/70 transition-shadow focus-within:ring-2 focus-within:ring-ring/50",
          (error || overLimit) &&
            "ring-2 ring-destructive focus-within:ring-destructive/60",
        )}
      >
        <MarkdownEditorSurface
          id="knowledge-doc-content"
          value={content}
          onChange={(next) => {
            setContent(next);
            setError(null);
          }}
          mode={mode}
          onModeChange={changeMode}
          ariaInvalid={Boolean(error || overLimit)}
          ariaLabel="Contenido del documento"
          modeTabsAriaLabel="Modo del editor de documento"
          toolbarAriaLabel="Formato del documento"
          visualPlaceholder="Escribe el contenido del documento o usa / para dar formato…"
          markdownPlaceholder="## Título\nEscribe el contenido del documento en Markdown…"
          minHeightClassName="min-h-64"
          canvasClassName="markdown-editor-compact max-h-[min(48vh,26rem)] overflow-y-auto"
          textareaClassName="max-h-[min(48vh,26rem)] overflow-y-auto"
          portalContainer={portalContainer}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p
          role={error || overLimit ? "alert" : undefined}
          className={cn(
            "min-w-0 flex-1 text-[13px]",
            error || overLimit ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {footerMessage}
        </p>
        <span
          className={cn(
            "shrink-0 text-xs tabular-nums",
            overLimit ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {countsTowardLimit
            ? `${formatNumber(charCount)} / ${formatNumber(usage.maxCharsPerFile)} caracteres${availableCompanyBudget < usage.maxCharsPerFile ? ` · ${formatNumber(availableCompanyBudget)} disp.` : ""}`
            : `${formatNumber(charCount)} caracteres · no consume límite`}
        </span>
      </div>

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={saving}
          onClick={onRequestClose}
        >
          Cancelar
        </Button>
        <Button type="submit" disabled={!canSubmit}>
          {saving ? <Spinner /> : null}
          {isCreate ? "Crear documento" : "Guardar cambios"}
        </Button>
      </DialogFooter>
    </form>
  );
}
