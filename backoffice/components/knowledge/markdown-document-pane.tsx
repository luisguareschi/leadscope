"use client";

import {
  Fragment,
  useEffect,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeftIcon, EllipsisVerticalIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import {
  MarkdownEditorSurface,
  useIsMac,
  useMarkdownEditorMode,
} from "@/components/markdown/markdown-editor";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { ApiError } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import type { KnowledgeTree } from "@/lib/knowledge-tree";
import {
  useCreateKnowledgeDocument,
  useKnowledgeFileText,
  useUpdateKnowledgeDocument,
} from "@/lib/queries";
import type { KnowledgeFile, KnowledgeList } from "@/lib/types";
import { cn } from "@/lib/utils";
import { DESCRIPTION_MAX_LENGTH } from "./description-dialog";
import {
  AttachOnlyBadge,
  isAttachOnly,
  KnowledgeFileMenuItems,
  VisibilityBadge,
  type KnowledgeFileActions,
} from "./knowledge-shared";
import { splitExtension } from "./name-dialog";

export type MarkdownDocumentPaneRequest =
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

function PaneBreadcrumb({
  tree,
  folderId,
  title,
  onClickRoot,
}: {
  tree: KnowledgeTree;
  folderId: string | null;
  title: string;
  onClickRoot: () => void;
}) {
  const segments = tree.path(folderId);
  return (
    <nav
      aria-label="Ubicación del documento"
      className="hidden min-w-0 items-center gap-1.5 text-xs text-muted-foreground lg:flex"
    >
      <button
        type="button"
        onClick={onClickRoot}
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
      <span className="truncate font-medium text-foreground">{title}</span>
    </nav>
  );
}

export function MarkdownDocumentPane({
  request,
  tree,
  usage,
  fileActions,
  onDirtyChange,
  onSavingChange,
  onCreated,
  onRequestClose,
  onDiscardClose,
}: {
  request: MarkdownDocumentPaneRequest;
  tree: KnowledgeTree;
  usage: KnowledgeList["usage"];
  fileActions: KnowledgeFileActions;
  onDirtyChange: (dirty: boolean) => void;
  onSavingChange: (saving: boolean) => void;
  onCreated: (file: KnowledgeFile) => void;
  onRequestClose: () => void;
  onDiscardClose: () => void;
}) {
  if (request.mode === "create") {
    return (
      <MarkdownDocumentEditor
        request={request}
        initialContent=""
        tree={tree}
        usage={usage}
        fileActions={fileActions}
        onDirtyChange={onDirtyChange}
        onSavingChange={onSavingChange}
        onCreated={onCreated}
        onRequestClose={onRequestClose}
        onDiscardClose={onDiscardClose}
      />
    );
  }

  return (
    <EditMarkdownLoader
      request={request}
      tree={tree}
      usage={usage}
      fileActions={fileActions}
      onDirtyChange={onDirtyChange}
      onSavingChange={onSavingChange}
      onCreated={onCreated}
      onRequestClose={onRequestClose}
      onDiscardClose={onDiscardClose}
    />
  );
}

function EditMarkdownLoader({
  request,
  tree,
  usage,
  fileActions,
  onDirtyChange,
  onSavingChange,
  onCreated,
  onRequestClose,
  onDiscardClose,
}: {
  request: Extract<MarkdownDocumentPaneRequest, { mode: "edit" }>;
  tree: KnowledgeTree;
  usage: KnowledgeList["usage"];
  fileActions: KnowledgeFileActions;
  onDirtyChange: (dirty: boolean) => void;
  onSavingChange: (saving: boolean) => void;
  onCreated: (file: KnowledgeFile) => void;
  onRequestClose: () => void;
  onDiscardClose: () => void;
}) {
  const { file } = request;
  const textQuery = useKnowledgeFileText(file.id);

  if (textQuery.data) {
    return (
      <MarkdownDocumentEditor
        request={request}
        initialContent={textQuery.data.file.text}
        tree={tree}
        usage={usage}
        fileActions={fileActions}
        onDirtyChange={onDirtyChange}
        onSavingChange={onSavingChange}
        onCreated={onCreated}
        onRequestClose={onRequestClose}
        onDiscardClose={onDiscardClose}
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-12 shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3 py-1.5 sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-ml-1.5 shrink-0 lg:hidden"
            onClick={onRequestClose}
          >
            <ArrowLeftIcon />
            Conocimiento
          </Button>
          <PaneBreadcrumb
            tree={tree}
            folderId={file.folderId}
            title={file.name}
            onClickRoot={onRequestClose}
          />
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Cerrar documento"
          className="hidden shrink-0 lg:inline-flex"
          onClick={onRequestClose}
        >
          <XIcon />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-6 sm:px-8">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
          {textQuery.isError ? (
            <>
              <Alert variant="destructive">
                <AlertTitle>No se pudo cargar el documento</AlertTitle>
                <AlertDescription>{textQuery.error.message}</AlertDescription>
              </Alert>
              <div>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void textQuery.refetch()}
                  disabled={textQuery.isFetching}
                >
                  {textQuery.isFetching ? <Spinner /> : null}
                  Reintentar
                </Button>
              </div>
            </>
          ) : (
            <>
              <Skeleton className="h-8 w-2/5 rounded-lg" />
              <Skeleton className="h-4 w-3/5 rounded-md" />
              <div className="mt-4 flex flex-col gap-2.5 border-t border-border/70 pt-6">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-11/12" />
                <Skeleton className="h-4 w-4/5" />
                <Skeleton className="h-4 w-2/3" />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function MarkdownDocumentEditor({
  request,
  initialContent,
  tree,
  usage,
  fileActions,
  onDirtyChange,
  onSavingChange,
  onCreated,
  onRequestClose,
  onDiscardClose,
}: {
  request: MarkdownDocumentPaneRequest;
  initialContent: string;
  tree: KnowledgeTree;
  usage: KnowledgeList["usage"];
  fileActions: KnowledgeFileActions;
  onDirtyChange: (dirty: boolean) => void;
  onSavingChange: (saving: boolean) => void;
  onCreated: (file: KnowledgeFile) => void;
  onRequestClose: () => void;
  onDiscardClose: () => void;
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
  const [baselineName, setBaselineName] = useState(file?.name ?? "");
  const [baselineDescription, setBaselineDescription] = useState(
    file?.description ?? "",
  );
  const [baselineContent, setBaselineContent] = useState(initialContent);
  const [prevServerName, setPrevServerName] = useState(file?.name ?? "");
  const [prevServerDescription, setPrevServerDescription] = useState(
    file?.description ?? "",
  );
  const [prevServerContent, setPrevServerContent] = useState(initialContent);
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);

  const queryClient = useQueryClient();
  const [mode, changeMode] = useMarkdownEditorMode();
  const isMac = useIsMac();
  const createDoc = useCreateKnowledgeDocument();
  const updateDoc = useUpdateKnowledgeDocument();
  const saving = createDoc.isPending || updateDoc.isPending;

  // Keep baselines synchronized with server updates; only overwrite clean draft inputs.
  if (file && file.name !== prevServerName) {
    setPrevServerName(file.name);
    if (normalizeDocumentName(nameInput, extension) === baselineName) {
      setNameInput(splitExtension(file.name)[0]);
    }
    setBaselineName(file.name);
  }
  const serverDescription = file?.description ?? "";
  if (file && serverDescription !== prevServerDescription) {
    setPrevServerDescription(serverDescription);
    if (descriptionInput.trim() === baselineDescription.trim()) {
      setDescriptionInput(serverDescription);
    }
    setBaselineDescription(serverDescription);
  }
  if (!isCreate && initialContent !== prevServerContent) {
    setPrevServerContent(initialContent);
    if (content.trim() === baselineContent.trim()) {
      setContent(initialContent);
    }
    setBaselineContent(initialContent);
  }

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
    : fullName !== baselineName ||
      trimmedDescription !== baselineDescription.trim() ||
      trimmedContent !== baselineContent.trim();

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
        queryClient.setQueryData(["knowledge", "file", result.file.id], {
          file: { ...result.file, text: content },
        });
        toast.success(`Documento "${result.file.name}" creado.`);
        onCreated(result.file);
      } else {
        const result = await updateDoc.mutateAsync({
          id: request.file.id,
          content,
          ...(fullName !== baselineName ? { name: fullName } : {}),
          ...(trimmedDescription !== baselineDescription.trim()
            ? { description: trimmedDescription || null }
            : {}),
        });
        const nextDesc = result.file.description ?? "";
        setBaselineName(result.file.name);
        setPrevServerName(result.file.name);
        setNameInput(splitExtension(result.file.name)[0]);
        setBaselineDescription(nextDesc);
        setPrevServerDescription(nextDesc);
        setDescriptionInput(nextDesc);
        setBaselineContent(content);
        setPrevServerContent(content);
        toast.success("Documento actualizado.");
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

  const discardChanges = () => {
    if (saving) return;
    if (isCreate) {
      onDiscardClose();
      return;
    }
    const [base] = splitExtension(baselineName);
    setNameInput(base);
    setDescriptionInput(baselineDescription);
    setContent(baselineContent);
    setError(null);
    setNameError(null);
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
  const attachOnly = file !== null && isAttachOnly(file);
  const shortcut = isMac ? "⌘S" : "Ctrl+S";

  const limitHint = overFileLimit
    ? `Supera el máximo de ${formatNumber(usage.maxCharsPerFile)} caracteres por archivo.`
    : overCompanyLimit
      ? `Supera el espacio disponible de la empresa (${formatNumber(availableCompanyBudget)} caracteres).`
      : null;

  const statusMessage =
    error ??
    limitHint ??
    (mode === "visual"
      ? `Escribe / para insertar bloques · ${shortcut} para guardar`
      : `Formato Markdown · ${shortcut} para guardar`);

  const documentHeader = (
    <div className="mb-5 border-b border-border/70 pb-4">
      <div className="flex items-center gap-2">
        <input
          id="knowledge-doc-name"
          type="text"
          autoFocus={isCreate}
          autoComplete="off"
          maxLength={200}
          value={nameInput}
          placeholder={isCreate ? "Ej.: Notas comerciales" : "Sin título"}
          aria-label="Nombre del documento"
          aria-invalid={nameError ? true : undefined}
          className="min-w-0 flex-1 bg-transparent font-heading text-2xl font-semibold tracking-tight text-foreground outline-none placeholder:text-muted-foreground/50"
          onKeyDown={(event) => {
            if (event.key === "Enter") event.preventDefault();
          }}
          onChange={(event) => {
            setNameInput(event.target.value);
            setNameError(null);
            setError(null);
          }}
        />
        <span className="shrink-0 rounded-md bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground">
          {extension}
        </span>
      </div>
      {nameError ? (
        <p role="alert" className="mt-1.5 text-xs text-destructive">
          {nameError}
        </p>
      ) : null}
      <input
        id="knowledge-doc-description"
        type="text"
        autoComplete="off"
        maxLength={DESCRIPTION_MAX_LENGTH}
        value={descriptionInput}
        placeholder="Añade una descripción breve para el asistente (opcional)…"
        aria-label="Descripción del documento"
        className="mt-2 w-full bg-transparent text-sm text-muted-foreground outline-none placeholder:text-muted-foreground/60"
        onKeyDown={(event) => {
          if (event.key === "Enter") event.preventDefault();
        }}
        onChange={(event) => {
          setDescriptionInput(event.target.value);
          setError(null);
        }}
      />
    </div>
  );

  return (
    <form
      onSubmit={onSubmit}
      onKeyDown={onFormKeyDown}
      className="flex min-h-0 flex-1 flex-col"
    >
      {/* Top bar */}
      <div className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/70 px-3 py-1.5 sm:px-4">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-ml-1.5 shrink-0 lg:hidden"
            onClick={onRequestClose}
          >
            <ArrowLeftIcon />
            Conocimiento
          </Button>
          <PaneBreadcrumb
            tree={tree}
            folderId={folderId}
            title={isCreate ? "Nuevo documento" : (file?.name ?? "Documento")}
            onClickRoot={onRequestClose}
          />
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {attachOnly ? (
            <AttachOnlyBadge className="hidden sm:inline-flex" />
          ) : (
            <VisibilityBadge
              visibility={file?.visibility ?? "internal"}
              className="hidden sm:inline-flex"
            />
          )}

          {dirty ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={saving}
              onClick={discardChanges}
            >
              Descartar
            </Button>
          ) : null}

          <Button type="submit" size="sm" disabled={!canSubmit}>
            {saving ? <Spinner /> : null}
            {isCreate ? "Crear documento" : "Guardar"}
          </Button>

          {file ? (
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
                <KnowledgeFileMenuItems
                  file={file}
                  actions={fileActions}
                  includeInlineEditable={false}
                />
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Cerrar documento"
            className="hidden lg:inline-flex"
            onClick={onRequestClose}
          >
            <XIcon />
          </Button>
        </div>
      </div>

      {/* Sticky editor toolbar + unified scrolling document sheet */}
      <MarkdownEditorSurface
        id="knowledge-doc-content"
        layout="scroll-sheet"
        documentHeader={documentHeader}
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
      />

      {/* Bottom status bar */}
      <div className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border/70 px-4 py-2 text-xs">
        <p
          role={error || overLimit ? "alert" : undefined}
          className={cn(
            "min-w-0 flex-1 truncate",
            error || overLimit ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {statusMessage}
        </p>
        <span
          className={cn(
            "shrink-0 tabular-nums",
            overLimit ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {countsTowardLimit
            ? `${formatNumber(charCount)} / ${formatNumber(usage.maxCharsPerFile)} caracteres${availableCompanyBudget < usage.maxCharsPerFile ? ` · ${formatNumber(availableCompanyBudget)} disp.` : ""}`
            : `${formatNumber(charCount)} caracteres · no consume límite`}
        </span>
      </div>
    </form>
  );
}
