"use client";

import "./xlsx-wasm";

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  XlsxViewer,
  XlsxViewerProvider,
  useXlsxViewer,
  useXlsxViewerEditing,
  type XlsxContextMenuAction,
  type XlsxContextMenuActionId,
  type XlsxContextMenuRenderProps,
} from "@extend-ai/react-xlsx";
import {
  ArrowLeftIcon,
  DownloadIcon,
  EllipsisVerticalIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  LockIcon,
  PlusIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import { useIsMac } from "@/components/markdown/markdown-editor";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ApiError } from "@/lib/api";
import { formatBytes, formatNumber, formatRelative } from "@/lib/format";
import type { KnowledgeTree } from "@/lib/knowledge-tree";
import {
  useCreateKnowledgeSpreadsheet,
  useFetchBlob,
  useKnowledgeFileText,
  useSaveKnowledgeSpreadsheet,
} from "@/lib/queries";
import type { KnowledgeFile } from "@/lib/types";
import { cn } from "@/lib/utils";
import { createBlankWorkbookBuffer } from "./blank-workbook";
import { DESCRIPTION_MAX_LENGTH } from "./description-dialog";
import {
  AttachOnlyBadge,
  FormatIcon,
  isAttachOnly,
  KnowledgeFileMenuItems,
  VisibilityBadge,
  type KnowledgeFileActions,
} from "./knowledge-shared";
import {
  createSpreadsheetCapabilities,
  SPANISH_XLSX_MESSAGES,
  type CreatableSpreadsheetFormat,
  type SpreadsheetCapabilities,
} from "./spreadsheet-model";
import { SpreadsheetToolbar } from "./spreadsheet-toolbar";

type ViewTab = "sheet" | "text";

type BufferState = {
  buffer: ArrayBuffer | null;
  loading: boolean;
  error: string | null;
};

const CSV_DISALLOWED_CONTEXT_ACTIONS = new Set<XlsxContextMenuActionId>([
  "mergeCells",
  "mergeAndCenter",
  "mergeAcross",
  "unmergeCells",
  "hideRows",
  "unhideRows",
  "hideColumns",
  "unhideColumns",
  "rowHeight",
  "columnWidth",
]);

function filterCsvContextActions(
  actions: XlsxContextMenuAction[],
): XlsxContextMenuAction[] {
  const filtered: XlsxContextMenuAction[] = [];
  let pendingSeparator = false;

  for (const action of actions) {
    if (action.separatorBefore) {
      pendingSeparator = true;
    }
    if (CSV_DISALLOWED_CONTEXT_ACTIONS.has(action.id)) {
      continue;
    }
    filtered.push({
      ...action,
      separatorBefore: filtered.length > 0 && pendingSeparator,
    });
    pendingSeparator = false;
  }

  return filtered;
}

function renderCsvContextMenu({
  actions,
  busy,
  runAction,
}: XlsxContextMenuRenderProps) {
  const visibleActions = filterCsvContextActions(actions);
  if (visibleActions.length === 0) return null;

  return (
    <>
      {visibleActions.map((action) => (
        <Fragment key={action.id}>
          {action.separatorBefore ? (
            <div role="separator" className="-mx-1.5 my-1.5 h-px bg-border" />
          ) : null}
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            disabled={busy || action.disabled}
            className={cn(
              "flex w-full cursor-default items-center justify-between gap-4 rounded-md px-2.5 py-1.5 text-left text-sm outline-hidden select-none hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground disabled:pointer-events-none disabled:opacity-50",
              action.destructive &&
                "text-destructive hover:bg-destructive/10 hover:text-destructive focus-visible:bg-destructive/10 focus-visible:text-destructive dark:hover:bg-destructive/20 dark:focus-visible:bg-destructive/20",
            )}
            onClick={() => {
              void runAction(action.id);
            }}
          >
            <span>{action.label}</span>
            {action.shortcut ? (
              <span className="ml-auto text-xs tracking-widest text-muted-foreground">
                {action.shortcut}
              </span>
            ) : null}
          </button>
        </Fragment>
      ))}
    </>
  );
}

export type SpreadsheetDocumentPaneRequest =
  | {
      mode: "create";
      format: CreatableSpreadsheetFormat;
      folderId: string | null;
    }
  | {
      mode: "edit";
      file: KnowledgeFile;
      capabilities: SpreadsheetCapabilities;
    };

export type SpreadsheetDocumentPaneProps = {
  request: SpreadsheetDocumentPaneRequest;
  maxFileBytes: number;
  tree: KnowledgeTree;
  fileActions: KnowledgeFileActions;
  onDirtyChange: (dirty: boolean) => void;
  onSavingChange: (saving: boolean) => void;
  onCreated: (file: KnowledgeFile) => void;
  onRequestClose: () => void;
  onDiscardClose: () => void;
};

/** Strips any duplicate trailing `.xlsx`/`.csv` the user typed so we never save `Lista.xlsx.xlsx`. */
function normalizeSpreadsheetName(
  raw: string,
  format: CreatableSpreadsheetFormat,
): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const pattern = format === "xlsx" ? /\.xlsx$/i : /\.csv$/i;
  const stripped = trimmed.replace(pattern, "").trim();
  if (!stripped) return "";
  return `${stripped}.${format}`;
}

export function SpreadsheetDocumentPane({
  request,
  maxFileBytes,
  tree,
  fileActions,
  onDirtyChange,
  onSavingChange,
  onCreated,
  onRequestClose,
  onDiscardClose,
}: SpreadsheetDocumentPaneProps) {
  if (request.mode === "create") {
    return (
      <CreateSpreadsheetPane
        request={request}
        maxFileBytes={maxFileBytes}
        tree={tree}
        onDirtyChange={onDirtyChange}
        onSavingChange={onSavingChange}
        onCreated={onCreated}
        onRequestClose={onRequestClose}
        onDiscardClose={onDiscardClose}
      />
    );
  }

  return (
    <EditSpreadsheetPane
      file={request.file}
      capabilities={request.capabilities}
      maxFileBytes={maxFileBytes}
      tree={tree}
      fileActions={fileActions}
      onDirtyChange={onDirtyChange}
      onSavingChange={onSavingChange}
      onClose={onRequestClose}
    />
  );
}

function CreateSpreadsheetPane({
  request,
  maxFileBytes,
  tree,
  onDirtyChange,
  onSavingChange,
  onCreated,
  onRequestClose,
  onDiscardClose,
}: {
  request: Extract<SpreadsheetDocumentPaneRequest, { mode: "create" }>;
  maxFileBytes: number;
  tree: KnowledgeTree;
  onDirtyChange: (dirty: boolean) => void;
  onSavingChange: (saving: boolean) => void;
  onCreated: (file: KnowledgeFile) => void;
  onRequestClose: () => void;
  onDiscardClose: () => void;
}) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";
  const blankBuffer = useMemo(() => createBlankWorkbookBuffer(), []);
  const capabilities = useMemo(
    () => createSpreadsheetCapabilities(request.format),
    [request.format],
  );

  useEffect(() => {
    return () => {
      onDirtyChange(false);
      onSavingChange(false);
    };
  }, [onDirtyChange, onSavingChange]);

  return (
    <XlsxViewerProvider
      file={blankBuffer}
      fileName={request.format === "xlsx" ? "nueva-hoja.xlsx" : "nuevo.csv"}
      maxFileSizeBytes={maxFileBytes}
      readOnly={false}
      isDark={isDark}
      locale="es"
      messages={SPANISH_XLSX_MESSAGES}
    >
      <CreateSpreadsheetSurface
        request={request}
        capabilities={capabilities}
        tree={tree}
        isDark={isDark}
        onDirtyChange={onDirtyChange}
        onSavingChange={onSavingChange}
        onCreated={onCreated}
        onRequestClose={onRequestClose}
        onDiscardClose={onDiscardClose}
      />
    </XlsxViewerProvider>
  );
}

function CreateSpreadsheetSurface({
  request,
  capabilities,
  tree,
  isDark,
  onDirtyChange,
  onSavingChange,
  onCreated,
  onRequestClose,
  onDiscardClose,
}: {
  request: Extract<SpreadsheetDocumentPaneRequest, { mode: "create" }>;
  capabilities: SpreadsheetCapabilities;
  tree: KnowledgeTree;
  isDark: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onSavingChange: (saving: boolean) => void;
  onCreated: (file: KnowledgeFile) => void;
  onRequestClose: () => void;
  onDiscardClose: () => void;
}) {
  const controller = useXlsxViewer();
  const editing = useXlsxViewerEditing();
  const isMac = useIsMac();
  const createSpreadsheet = useCreateKnowledgeSpreadsheet();

  const paneRef = useRef<HTMLDivElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const descriptionInputRef = useRef<HTMLInputElement>(null);
  const pendingSaveRef = useRef(false);
  const savingInFlightRef = useRef(false);

  const [nameInput, setNameInput] = useState("");
  const [descriptionInput, setDescriptionInput] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveErrorRevision, setSaveErrorRevision] = useState<number | null>(
    null,
  );
  const [exporting, setExporting] = useState(false);
  const [saveRequestCount, setSaveRequestCount] = useState(0);
  const [initialRevision, setInitialRevision] = useState<number | null>(null);

  if (initialRevision === null && !controller.isLoading && !controller.error) {
    setInitialRevision(controller.revision);
  }
  if (
    saveError !== null &&
    saveErrorRevision !== null &&
    controller.revision !== saveErrorRevision
  ) {
    setSaveError(null);
    setSaveErrorRevision(null);
  }

  const fullName = normalizeSpreadsheetName(nameInput, request.format);
  const trimmedDescription = descriptionInput.trim();
  const saving = exporting || createSpreadsheet.isPending;

  const hasCellEdits =
    initialRevision !== null &&
    !controller.isLoading &&
    !controller.error &&
    controller.revision !== initialRevision &&
    editing.canUndo;

  const dirty =
    nameInput.trim() !== "" || trimmedDescription !== "" || hasCellEdits;

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    onSavingChange(saving);
  }, [saving, onSavingChange]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const handleCreate = useCallback(async () => {
    if (
      saving ||
      savingInFlightRef.current ||
      controller.isLoading ||
      controller.error
    ) {
      return;
    }
    if (!fullName) {
      setNameError("Escribe un nombre para el archivo.");
      nameInputRef.current?.focus();
      return;
    }
    savingInFlightRef.current = true;
    setExporting(true);
    setSaveError(null);
    setNameError(null);
    try {
      const bytes = await controller.getXlsxBytes();
      if (!bytes || bytes.byteLength === 0) {
        setSaveError(
          "No se pudieron preparar los datos de la hoja para crear el archivo.",
        );
        setSaveErrorRevision(controller.revision);
        return;
      }
      const result = await createSpreadsheet.mutateAsync({
        name: fullName,
        format: request.format,
        bytes,
        folderId: request.folderId,
        ...(trimmedDescription ? { description: trimmedDescription } : {}),
      });
      toast.success(
        request.format === "xlsx"
          ? `Hoja "${result.file.name}" creada.`
          : `Archivo "${result.file.name}" creado.`,
      );
      onCreated(result.file);
    } catch (cause) {
      if (cause instanceof ApiError) {
        const isNameError =
          Boolean(cause.fields?.name) ||
          cause.code === "name_taken" ||
          cause.code === "invalid_name";
        if (isNameError) {
          setNameError(cause.fields?.name ?? cause.message);
          nameInputRef.current?.focus();
        } else {
          setSaveError(cause.message);
          setSaveErrorRevision(controller.revision);
        }
      } else {
        setSaveError(
          cause instanceof Error
            ? cause.message
            : "No se pudo crear el archivo.",
        );
        setSaveErrorRevision(controller.revision);
      }
    } finally {
      savingInFlightRef.current = false;
      setExporting(false);
    }
  }, [
    saving,
    controller,
    fullName,
    createSpreadsheet,
    request.format,
    request.folderId,
    trimmedDescription,
    onCreated,
  ]);

  useEffect(() => {
    if (!pendingSaveRef.current) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled || !pendingSaveRef.current) return;
      pendingSaveRef.current = false;
      void handleCreate();
    });
    return () => {
      cancelled = true;
    };
  }, [saveRequestCount, controller.revision, handleCreate]);

  const requestCreate = () => {
    if (
      saving ||
      savingInFlightRef.current ||
      controller.isLoading ||
      controller.error
    ) {
      return;
    }
    if (!fullName) {
      setNameError("Escribe un nombre para el archivo.");
      nameInputRef.current?.focus();
      return;
    }
    const activeEl = document.activeElement;
    const isGridEditorInput =
      activeEl instanceof HTMLElement &&
      paneRef.current?.contains(activeEl) &&
      activeEl !== nameInputRef.current &&
      activeEl !== descriptionInputRef.current &&
      (activeEl.tagName === "INPUT" ||
        activeEl.tagName === "TEXTAREA" ||
        activeEl.isContentEditable);
    if (isGridEditorInput) {
      // Blurring synchronously commits both the formula bar <input> and XlsxViewer's inline <textarea>.
      pendingSaveRef.current = true;
      activeEl.blur();
      setSaveRequestCount((count) => count + 1);
      return;
    }
    void handleCreate();
  };

  const onPaneKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (
      (event.metaKey || event.ctrlKey) &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === "s"
    ) {
      event.preventDefault();
      requestCreate();
    }
  };

  const isXlsx = request.format === "xlsx";
  const shortcut = isMac ? "⌘S" : "Ctrl+S";
  const inlineError = saveError ?? controller.error?.message ?? null;

  return (
    <div
      ref={paneRef}
      onKeyDownCapture={onPaneKeyDownCapture}
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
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
            folderId={request.folderId}
            name={isXlsx ? "Nueva hoja Excel" : "Nuevo archivo CSV"}
            onClickRoot={onRequestClose}
          />
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <VisibilityBadge
            visibility="internal"
            className="hidden sm:inline-flex"
          />

          {dirty ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={saving}
              onClick={onDiscardClose}
            >
              Descartar
            </Button>
          ) : null}

          <Button
            type="button"
            size="sm"
            disabled={
              saving ||
              controller.isLoading ||
              Boolean(controller.error) ||
              !fullName
            }
            onClick={requestCreate}
          >
            {saving ? <Spinner /> : null}
            {isXlsx ? "Crear hoja" : "Crear CSV"}
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Cerrar archivo"
            className="hidden lg:inline-flex"
            onClick={onRequestClose}
          >
            <XIcon />
          </Button>
        </div>
      </div>

      {/* Compact inline name & description bar */}
      <div className="shrink-0 border-b border-border/60 bg-muted/25 px-3 py-2.5 sm:px-4">
        <div className="flex flex-wrap items-center gap-2">
          <FormatIcon format={request.format} className="size-4 shrink-0" />
          <input
            ref={nameInputRef}
            id="knowledge-sheet-name"
            type="text"
            autoFocus
            autoComplete="off"
            maxLength={200}
            value={nameInput}
            placeholder={
              isXlsx ? "Ej.: Lista de precios" : "Ej.: Catálogo de productos"
            }
            aria-label={
              isXlsx ? "Nombre de la hoja de cálculo" : "Nombre del archivo CSV"
            }
            aria-invalid={nameError ? true : undefined}
            className="min-w-40 flex-1 bg-transparent font-heading text-base font-semibold tracking-tight text-foreground outline-none placeholder:text-muted-foreground/55"
            onKeyDown={(event) => {
              if (event.key === "Enter") event.preventDefault();
            }}
            onChange={(event) => {
              setNameInput(event.target.value);
              setNameError(null);
              setSaveError(null);
            }}
          />
          <span className="shrink-0 rounded-md bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground">
            .{request.format}
          </span>
          {!isXlsx ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <span className="inline-flex shrink-0 cursor-default items-center rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground" />
                }
              >
                Solo datos · formato CSV
              </TooltipTrigger>
              <TooltipContent side="bottom">
                Los archivos CSV/TSV guardan los valores de las celdas sin
                estilos ni pestañas múltiples.
              </TooltipContent>
            </Tooltip>
          ) : null}
        </div>
        {nameError ? (
          <p role="alert" className="mt-1 pl-6 text-xs text-destructive">
            {nameError}
          </p>
        ) : null}
        <input
          ref={descriptionInputRef}
          id="knowledge-sheet-description"
          type="text"
          autoComplete="off"
          maxLength={DESCRIPTION_MAX_LENGTH}
          value={descriptionInput}
          placeholder="Añade una descripción breve para el asistente (opcional)…"
          aria-label="Descripción del archivo"
          className="mt-1 w-full bg-transparent pl-6 text-xs text-muted-foreground outline-none placeholder:text-muted-foreground/60"
          onKeyDown={(event) => {
            if (event.key === "Enter") event.preventDefault();
          }}
          onChange={(event) => {
            setDescriptionInput(event.target.value);
            setSaveError(null);
          }}
        />
      </div>

      {inlineError ? (
        <div className="shrink-0 border-b border-border/60 px-3 py-2 sm:px-4">
          <Alert variant="destructive">
            <AlertTitle>
              {saveError
                ? "No se pudo crear el archivo"
                : "No se pudo abrir la hoja de cálculo"}
            </AlertTitle>
            <AlertDescription>{inlineError}</AlertDescription>
          </Alert>
        </div>
      ) : null}

      <SpreadsheetGridSection
        capabilities={capabilities}
        isDark={isDark}
        status={
          <span
            className={cn(
              "shrink-0 whitespace-nowrap",
              dirty ? "font-medium text-foreground" : "text-muted-foreground",
              !saving && !dirty && "hidden sm:inline",
            )}
          >
            {saving ? (
              "Creando…"
            ) : dirty ? (
              <>
                Cambios sin guardar
                <span className="hidden sm:inline">
                  {" "}
                  · {shortcut} para crear
                </span>
              </>
            ) : (
              `${shortcut} para crear`
            )}
          </span>
        }
      />
    </div>
  );
}

function SpreadsheetGridSection({
  capabilities,
  isDark,
  hidden = false,
  status,
}: {
  capabilities: SpreadsheetCapabilities;
  isDark: boolean;
  hidden?: boolean;
  status: ReactNode;
}) {
  const controller = useXlsxViewer();
  const canRemoveActiveSheet =
    capabilities.supportsSheets &&
    !controller.isLoading &&
    controller.sheets.length > 1 &&
    controller.activeTab?.kind === "sheet";

  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col overflow-hidden",
        hidden && "hidden",
      )}
    >
      <SpreadsheetToolbar capabilities={capabilities} />

      <div className="relative min-h-0 flex-1 overflow-hidden">
        <XlsxViewer
          showDefaultToolbar={false}
          rounded={false}
          height="100%"
          readOnly={!capabilities.editable}
          isDark={isDark}
          messages={SPANISH_XLSX_MESSAGES}
          renderContextMenu={
            capabilities.mode === "csv-editable"
              ? renderCsvContextMenu
              : undefined
          }
          contextMenuClassName={
            capabilities.mode === "csv-editable"
              ? "min-w-48 overflow-x-hidden overflow-y-auto rounded-xl border-0 bg-popover p-1.5 text-popover-foreground shadow-xl shadow-black/10 ring-1 ring-foreground/8 dark:shadow-black/40 dark:ring-white/8"
              : undefined
          }
          loadingState={
            <div className="flex h-full flex-col gap-3 p-4">
              <Skeleton className="h-7 w-full rounded-md" />
              <Skeleton className="min-h-0 w-full flex-1 rounded-lg" />
            </div>
          }
        />
      </div>

      <div className="flex min-h-10 shrink-0 items-center justify-between gap-3 border-t border-border/70 bg-muted/25 px-3 py-1 text-xs sm:px-4">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {controller.tabs.length > 0 ? (
            <div
              role="tablist"
              aria-label="Hojas del libro"
              className="flex items-center gap-1"
            >
              {controller.tabs.map((tab, index) => {
                const selected = index === controller.activeTabIndex;
                const canDeleteThisTab =
                  selected && canRemoveActiveSheet && tab.kind === "sheet";
                return (
                  <div
                    key={tab.id}
                    className={cn(
                      "inline-flex shrink-0 items-center rounded-md border transition-colors",
                      selected
                        ? "border-border bg-background text-foreground shadow-2xs"
                        : "border-transparent text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                    )}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      className={cn(
                        "px-2.5 py-1 text-xs font-medium outline-none focus-visible:underline",
                        (tab.visibility === "hidden" ||
                          tab.visibility === "veryHidden") &&
                          "italic opacity-75",
                      )}
                      onClick={() => controller.setActiveTabIndex(index)}
                    >
                      {tab.name}
                    </button>
                    {canDeleteThisTab ? (
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <button
                              type="button"
                              aria-label={`Eliminar hoja ${tab.name}`}
                              className="mr-1 inline-flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                              onClick={() => controller.removeActiveSheet()}
                            />
                          }
                        >
                          <XIcon className="size-3" />
                        </TooltipTrigger>
                        <TooltipContent side="top">
                          Eliminar hoja (se puede deshacer)
                        </TooltipContent>
                      </Tooltip>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}

          {capabilities.supportsSheets ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    disabled={controller.isLoading || Boolean(controller.error)}
                    aria-label="Añadir hoja"
                    className="size-6 shrink-0 rounded-md text-muted-foreground hover:text-foreground"
                    onClick={() => controller.addSheet("Hoja")}
                  />
                }
              >
                <PlusIcon className="size-3.5" />
              </TooltipTrigger>
              <TooltipContent side="top">Añadir hoja</TooltipContent>
            </Tooltip>
          ) : null}
        </div>

        {status}
      </div>
    </div>
  );
}

function EditSpreadsheetPane({
  file,
  capabilities,
  maxFileBytes,
  tree,
  fileActions,
  onDirtyChange,
  onSavingChange,
  onClose,
}: {
  file: KnowledgeFile;
  capabilities: SpreadsheetCapabilities;
  maxFileBytes: number;
  tree: KnowledgeTree;
  fileActions: KnowledgeFileActions;
  onDirtyChange: (dirty: boolean) => void;
  onSavingChange: (saving: boolean) => void;
  onClose: () => void;
}) {
  const fetchBlob = useFetchBlob();
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";

  const [activeTab, setActiveTab] = useState<ViewTab>("sheet");
  const [providerKey, setProviderKey] = useState(0);
  const [fetchNonce, setFetchNonce] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const [bufferState, setBufferState] = useState<BufferState>({
    buffer: null,
    loading: true,
    error: null,
  });

  // Track the updatedAt returned by our own save so we keep undo history & scroll position.
  const selfSavedUpdatedAtRef = useRef<string | null>(null);
  const lastFetchNonceRef = useRef(0);
  // Snapshot of the last loaded/saved buffer so "Descartar" resets cleanly without refetching.
  const baselineBufferRef = useRef<ArrayBuffer | null>(null);

  const workbookPath = `/internal/knowledge/files/${file.id}/workbook?v=${encodeURIComponent(file.updatedAt)}`;
  const downloadPath = `/internal/knowledge/files/${file.id}/download?v=${encodeURIComponent(file.updatedAt)}`;

  useEffect(() => {
    const isRetry = fetchNonce !== lastFetchNonceRef.current;
    lastFetchNonceRef.current = fetchNonce;
    if (
      !isRetry &&
      selfSavedUpdatedAtRef.current !== null &&
      selfSavedUpdatedAtRef.current === file.updatedAt
    ) {
      return;
    }

    let cancelled = false;
    void (async () => {
      setBufferState({ buffer: null, loading: true, error: null });
      try {
        const blob = await fetchBlob(workbookPath);
        const arrayBuffer = await blob.arrayBuffer();
        if (cancelled) return;
        selfSavedUpdatedAtRef.current = null;
        baselineBufferRef.current = arrayBuffer.slice(0);
        setBufferState({ buffer: arrayBuffer, loading: false, error: null });
        setProviderKey((current) => current + 1);
      } catch (cause) {
        if (cancelled) return;
        setBufferState({
          buffer: null,
          loading: false,
          error:
            cause instanceof Error
              ? cause.message
              : "No se pudo cargar la hoja de cálculo.",
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [workbookPath, file.updatedAt, fetchBlob, fetchNonce]);

  useEffect(() => {
    return () => {
      onDirtyChange(false);
      onSavingChange(false);
    };
  }, [onDirtyChange, onSavingChange]);

  const handleSaved = useCallback(
    (savedFile: KnowledgeFile, savedBytes: Uint8Array) => {
      selfSavedUpdatedAtRef.current = savedFile.updatedAt;
      const copy = new Uint8Array(savedBytes.byteLength);
      copy.set(savedBytes);
      baselineBufferRef.current = copy.buffer;
    },
    [],
  );

  const handleDiscard = useCallback(() => {
    const baseline = baselineBufferRef.current;
    if (!baseline) {
      setFetchNonce((current) => current + 1);
      return;
    }
    setBufferState({
      buffer: baseline.slice(0),
      loading: false,
      error: null,
    });
    setProviderKey((current) => current + 1);
    onDirtyChange(false);
  }, [onDirtyChange]);

  const handleDownload = useCallback(async () => {
    if (!file.hasFile) return;
    setDownloading(true);
    try {
      const blob = await fetchBlob(downloadPath);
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
  }, [file.hasFile, file.name, fetchBlob, downloadPath]);

  const effectiveTab: ViewTab = file.charCount > 0 ? activeTab : "sheet";

  // Nudge the canvas grid to re-measure when returning from "Texto extraído".
  const handleTabChange = (next: ViewTab) => {
    setActiveTab(next);
    if (next === "sheet") {
      requestAnimationFrame(() => {
        window.dispatchEvent(new Event("resize"));
      });
    }
  };

  if (bufferState.loading || !bufferState.buffer) {
    return (
      <SpreadsheetLoadingShell
        file={file}
        capabilities={capabilities}
        tree={tree}
        fileActions={fileActions}
        downloading={downloading}
        error={bufferState.error}
        activeTab={effectiveTab}
        onTabChange={handleTabChange}
        onDownload={() => void handleDownload()}
        onRetry={() => setFetchNonce((current) => current + 1)}
        onClose={onClose}
      />
    );
  }

  return (
    <XlsxViewerProvider
      key={providerKey}
      file={bufferState.buffer}
      fileName={file.name}
      maxFileSizeBytes={maxFileBytes}
      readOnly={!capabilities.editable}
      isDark={isDark}
      locale="es"
      messages={SPANISH_XLSX_MESSAGES}
    >
      <SpreadsheetWorkbookSurface
        file={file}
        capabilities={capabilities}
        tree={tree}
        fileActions={fileActions}
        isDark={isDark}
        activeTab={effectiveTab}
        downloading={downloading}
        onTabChange={handleTabChange}
        onDownload={() => void handleDownload()}
        onSaved={handleSaved}
        onDiscard={handleDiscard}
        onDirtyChange={onDirtyChange}
        onSavingChange={onSavingChange}
        onClose={onClose}
      />
    </XlsxViewerProvider>
  );
}

function PaneBreadcrumb({
  tree,
  folderId,
  name,
  onClickRoot,
}: {
  tree: KnowledgeTree;
  folderId: string | null;
  name: string;
  onClickRoot: () => void;
}) {
  const segments = tree.path(folderId);
  return (
    <nav
      aria-label="Ubicación del archivo"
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
      <span className="truncate font-medium text-foreground">{name}</span>
    </nav>
  );
}

function MetadataAndTabsBar({
  file,
  capabilities,
  activeTab,
  onTabChange,
}: {
  file: KnowledgeFile;
  capabilities: SpreadsheetCapabilities;
  activeTab: ViewTab;
  onTabChange: (next: ViewTab) => void;
}) {
  const showTabs = file.charCount > 0;
  return (
    <div className="flex shrink-0 flex-col gap-2 border-b border-border/60 bg-muted/25 px-3 py-2 text-xs text-muted-foreground sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-x-4 sm:px-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-center gap-2 text-sm font-medium text-foreground lg:hidden">
          <FormatIcon format={file.format} className="size-4 shrink-0" />
          <span className="min-w-0 truncate">{file.name}</span>
        </div>
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 tabular-nums">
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
          {capabilities.readonlyReason ? (
            <span
              title={capabilities.readonlyReason}
              className="ml-1 inline-flex shrink-0 items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground ring-1 ring-border/70"
            >
              <LockIcon className="size-2.5" />
              Solo lectura
            </span>
          ) : capabilities.mode === "csv-editable" ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <span className="ml-1 inline-flex shrink-0 cursor-default items-center rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground" />
                }
              >
                Solo datos · formato CSV
              </TooltipTrigger>
              <TooltipContent side="bottom">
                Los archivos CSV/TSV guardan los valores de las celdas sin
                estilos ni pestañas múltiples.
              </TooltipContent>
            </Tooltip>
          ) : null}
        </div>
        {file.description ? (
          <p className="text-foreground/80">{file.description}</p>
        ) : null}
      </div>

      {showTabs ? (
        <Tabs
          value={activeTab}
          onValueChange={(value) => {
            if (value === "sheet" || value === "text") onTabChange(value);
          }}
          className="shrink-0"
        >
          <TabsList className="h-8">
            <TabsTrigger value="sheet" className="px-2.5 text-xs">
              <FileSpreadsheetIcon className="size-3.5" />
              Hoja de cálculo
            </TabsTrigger>
            <TabsTrigger value="text" className="px-2.5 text-xs">
              <FileTextIcon className="size-3.5" />
              Texto extraído
            </TabsTrigger>
          </TabsList>
        </Tabs>
      ) : null}
    </div>
  );
}

function ExtractedTextView({ fileId }: { fileId: string }) {
  const textQuery = useKnowledgeFileText(fileId);
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-4 lg:p-5">
      <div className="min-h-0 flex-1 overflow-y-auto rounded-xl bg-muted/60 p-4">
        {textQuery.data ? (
          <pre className="font-mono text-xs leading-relaxed whitespace-pre-wrap">
            {textQuery.data.file.text}
          </pre>
        ) : textQuery.isError ? (
          <p className="text-sm text-destructive">{textQuery.error.message}</p>
        ) : (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        )}
      </div>
    </div>
  );
}

function SpreadsheetLoadingShell({
  file,
  capabilities,
  tree,
  fileActions,
  downloading,
  error,
  activeTab,
  onTabChange,
  onDownload,
  onRetry,
  onClose,
}: {
  file: KnowledgeFile;
  capabilities: SpreadsheetCapabilities;
  tree: KnowledgeTree;
  fileActions: KnowledgeFileActions;
  downloading: boolean;
  error: string | null;
  activeTab: ViewTab;
  onTabChange: (next: ViewTab) => void;
  onDownload: () => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const attachOnly = isAttachOnly(file);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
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
          <PaneBreadcrumb
            tree={tree}
            folderId={file.folderId}
            name={file.name}
            onClickRoot={onClose}
          />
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

          {file.hasFile ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={downloading}
              onClick={onDownload}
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

      <MetadataAndTabsBar
        file={file}
        capabilities={capabilities}
        activeTab={activeTab}
        onTabChange={onTabChange}
      />

      {activeTab === "text" && file.charCount > 0 ? (
        <ExtractedTextView fileId={file.id} />
      ) : error ? (
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
          <Alert variant="destructive">
            <AlertTitle>No se pudo cargar la hoja de cálculo</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
          <div>
            <Button type="button" size="sm" onClick={onRetry}>
              <RefreshCwIcon />
              Reintentar
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
          <div className="flex items-center gap-2">
            <Skeleton className="h-7 w-24 rounded-md" />
            <Skeleton className="h-7 w-40 rounded-md" />
            <Skeleton className="ml-auto h-7 w-24 rounded-md" />
          </div>
          <Skeleton className="h-8 w-full rounded-md" />
          <Skeleton className="min-h-0 w-full flex-1 rounded-lg" />
        </div>
      )}
    </div>
  );
}

function SpreadsheetWorkbookSurface({
  file,
  capabilities,
  tree,
  fileActions,
  isDark,
  activeTab,
  downloading,
  onTabChange,
  onDownload,
  onSaved,
  onDiscard,
  onDirtyChange,
  onSavingChange,
  onClose,
}: {
  file: KnowledgeFile;
  capabilities: SpreadsheetCapabilities;
  tree: KnowledgeTree;
  fileActions: KnowledgeFileActions;
  isDark: boolean;
  activeTab: ViewTab;
  downloading: boolean;
  onTabChange: (next: ViewTab) => void;
  onDownload: () => void;
  onSaved: (savedFile: KnowledgeFile, savedBytes: Uint8Array) => void;
  onDiscard: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onSavingChange: (saving: boolean) => void;
  onClose: () => void;
}) {
  const controller = useXlsxViewer();
  const editing = useXlsxViewerEditing();
  const isMac = useIsMac();
  const saveSpreadsheet = useSaveKnowledgeSpreadsheet();

  const paneRef = useRef<HTMLDivElement>(null);
  const pendingSaveRef = useRef(false);
  const savingInFlightRef = useRef(false);
  const [exporting, setExporting] = useState(false);
  const [saveRequestCount, setSaveRequestCount] = useState(0);
  const [savedRevision, setSavedRevision] = useState<number | null>(null);
  const [hasSavedOnce, setHasSavedOnce] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Capture the baseline revision as soon as the workbook finishes initial parsing.
  if (savedRevision === null && !controller.isLoading && !controller.error) {
    setSavedRevision(controller.revision);
  }

  const saving = exporting || saveSpreadsheet.isPending;
  const dirty =
    capabilities.editable &&
    savedRevision !== null &&
    !controller.isLoading &&
    !controller.error &&
    controller.revision !== savedRevision &&
    (hasSavedOnce || editing.canUndo);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    onSavingChange(saving);
  }, [saving, onSavingChange]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const handleSave = useCallback(async () => {
    if (
      !capabilities.editable ||
      !dirty ||
      saving ||
      savingInFlightRef.current ||
      controller.isLoading
    ) {
      return;
    }
    savingInFlightRef.current = true;
    setExporting(true);
    setSaveError(null);
    const revisionAtSave = controller.revision;
    try {
      const bytes = await controller.getXlsxBytes();
      if (!bytes || bytes.byteLength === 0) {
        setSaveError(
          "No se pudieron preparar los datos de la hoja para guardar.",
        );
        return;
      }
      await saveSpreadsheet.mutateAsync({
        id: file.id,
        bytes,
        fileName: file.name,
        onPersisted: (savedFile) => onSaved(savedFile, bytes),
      });
      setSavedRevision(revisionAtSave);
      setHasSavedOnce(true);
      toast.success("Hoja de cálculo guardada.");
    } catch (cause) {
      if (cause instanceof ApiError) {
        setSaveError(cause.message);
      } else {
        setSaveError(
          cause instanceof Error
            ? cause.message
            : "No se pudo guardar la hoja de cálculo.",
        );
      }
    } finally {
      savingInFlightRef.current = false;
      setExporting(false);
    }
  }, [
    capabilities.editable,
    dirty,
    saving,
    controller,
    saveSpreadsheet,
    file.id,
    file.name,
    onSaved,
  ]);

  useEffect(() => {
    if (!pendingSaveRef.current) return;
    if (!dirty) {
      pendingSaveRef.current = false;
      return;
    }
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled || !pendingSaveRef.current) return;
      pendingSaveRef.current = false;
      void handleSave();
    });
    return () => {
      cancelled = true;
    };
  }, [saveRequestCount, controller.revision, dirty, handleSave]);

  const onPaneKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (
      (event.metaKey || event.ctrlKey) &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === "s"
    ) {
      event.preventDefault();
      if (!capabilities.editable) return;
      const activeEl = document.activeElement;
      const isEditingInput =
        activeEl instanceof HTMLElement &&
        paneRef.current?.contains(activeEl) &&
        (activeEl.tagName === "INPUT" ||
          activeEl.tagName === "TEXTAREA" ||
          activeEl.isContentEditable);
      if (isEditingInput) {
        // Blurring synchronously commits both the formula bar <input> and XlsxViewer's inline <textarea>.
        pendingSaveRef.current = true;
        activeEl.blur();
        setSaveRequestCount((count) => count + 1);
        return;
      }
      void handleSave();
    }
  };

  const attachOnly = isAttachOnly(file);
  const shortcut = isMac ? "⌘S" : "Ctrl+S";
  const inlineError = saveError ?? controller.error?.message ?? null;

  return (
    <div
      ref={paneRef}
      onKeyDownCapture={onPaneKeyDownCapture}
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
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
          <PaneBreadcrumb
            tree={tree}
            folderId={file.folderId}
            name={file.name}
            onClickRoot={onClose}
          />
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

          {capabilities.editable && dirty ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={saving}
              onClick={onDiscard}
            >
              Descartar
            </Button>
          ) : null}

          {capabilities.editable ? (
            <Button
              type="button"
              size="sm"
              disabled={!dirty || saving || controller.isLoading}
              onClick={() => void handleSave()}
            >
              {saving ? <Spinner /> : null}
              Guardar
            </Button>
          ) : null}

          {file.hasFile ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={downloading}
              onClick={onDownload}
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

      <MetadataAndTabsBar
        file={file}
        capabilities={capabilities}
        activeTab={activeTab}
        onTabChange={onTabChange}
      />

      {inlineError ? (
        <div className="shrink-0 border-b border-border/60 px-3 py-2 sm:px-4">
          <Alert variant="destructive">
            <AlertTitle>
              {saveError
                ? "No se pudo guardar"
                : "No se pudo abrir la hoja de cálculo"}
            </AlertTitle>
            <AlertDescription>{inlineError}</AlertDescription>
          </Alert>
        </div>
      ) : null}

      {/* Keep spreadsheet mounted when inspecting extracted text so unsaved edits stay intact */}
      <SpreadsheetGridSection
        capabilities={capabilities}
        isDark={isDark}
        hidden={activeTab !== "sheet"}
        status={
          <span
            className={cn(
              "shrink-0 whitespace-nowrap",
              dirty ? "font-medium text-foreground" : "text-muted-foreground",
              !saving && !dirty && capabilities.editable && "hidden sm:inline",
            )}
          >
            {saving ? (
              "Guardando…"
            ) : dirty ? (
              <>
                Cambios sin guardar
                <span className="hidden sm:inline">
                  {" "}
                  · {shortcut} para guardar
                </span>
              </>
            ) : capabilities.editable ? (
              hasSavedOnce ? (
                `Guardado · ${shortcut} para guardar`
              ) : (
                `${shortcut} para guardar`
              )
            ) : (
              (capabilities.readonlyReason ?? "Solo lectura")
            )}
          </span>
        }
      />

      {activeTab === "text" && file.charCount > 0 ? (
        <ExtractedTextView fileId={file.id} />
      ) : null}
    </div>
  );
}
