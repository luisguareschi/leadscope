"use client";

import {
  useImperativeHandle,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type Ref,
} from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import {
  ArrowRightLeftIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  EllipsisIcon,
  FilePlus2Icon,
  FolderIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  GlobeIcon,
  PaperclipIcon,
  PencilIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatBytes, formatNumber } from "@/lib/format";
import { placeLabel, type KnowledgeTree } from "@/lib/knowledge-tree";
import type {
  KnowledgeFile,
  KnowledgeFolder,
  KnowledgeList,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  FormatIcon,
  isAttachOnly,
  KnowledgeFileMenuItems,
  NewKnowledgeFileMenuItems,
  type CreateKnowledgeKind,
  type KnowledgeFileActions,
  type KnowledgeSelection,
} from "./knowledge-shared";
import type { MoveRequest } from "./move-dialog";
import { rowMotion } from "./row-motion";
import {
  UploadRows,
  type UploadQueue,
  type UploadTarget,
} from "./upload-dropzone";

const COLLAPSED_KEY = "leadscope.knowledge.collapsed";
const ITEM_TYPE = "application/x-leadscope-knowledge";
/** Hovering a closed folder this long while dragging opens it. */
const OPEN_ON_HOVER_MS = 650;

type Row =
  | { kind: "folder"; folder: KnowledgeFolder; depth: number }
  | { kind: "file"; file: KnowledgeFile; depth: number }
  | { kind: "empty"; folderId: string; depth: number };

/** Where a drag would land: a folder id, or null for the root. Undefined is nowhere. */
type DropTarget = string | null | undefined;

function readCollapsed(): Set<string> {
  try {
    const stored = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]");
    return new Set(Array.isArray(stored) ? stored.map(String) : []);
  } catch {
    return new Set();
  }
}

/** Folders first, then files, each by name; a closed folder hides what is inside it. */
function visibleRows(tree: KnowledgeTree, collapsed: Set<string>): Row[] {
  const rows: Row[] = [];
  const walk = (folderId: string | null, depth: number) => {
    for (const folder of tree.childFolders(folderId)) {
      rows.push({ kind: "folder", folder, depth });
      if (collapsed.has(folder.id)) continue;
      const before = rows.length;
      walk(folder.id, depth + 1);
      if (rows.length === before) {
        rows.push({ kind: "empty", folderId: folder.id, depth: depth + 1 });
      }
    }
    for (const file of tree.childFiles(folderId)) {
      rows.push({ kind: "file", file, depth });
    }
  };
  walk(null, 0);
  return rows;
}

function rowFolder(row: Row): string | null {
  if (row.kind === "folder") return row.folder.id;
  if (row.kind === "empty") return row.folderId;
  return row.file.folderId;
}

const INDENT_STEP_PX = 16;
const ROW_BASE_PAD_PX = 8;
const ROW_OUTER_PAD_PX = 6;
const CHEVRON_CENTER_OFFSET_PX = 7;

function IndentGuides({ depth }: { depth: number }) {
  const levels = Math.min(depth, 6);
  if (levels <= 0) return null;
  return (
    <>
      {Array.from({ length: levels }, (_, level) => (
        <span
          key={level}
          aria-hidden
          style={{
            left: `${ROW_OUTER_PAD_PX + ROW_BASE_PAD_PX + level * INDENT_STEP_PX + CHEVRON_CENTER_OFFSET_PX}px`,
          }}
          className="pointer-events-none absolute inset-y-0 z-10 w-px bg-border/60 transition-colors group-hover/tree:bg-border"
        />
      ))}
    </>
  );
}

export type KnowledgeTreeRailHandle = {
  openPath: (folderId: string | null) => void;
};

export function KnowledgeTreeRail({
  ref,
  data,
  tree,
  selection,
  queue,
  replacingFileId,
  onSelectEmpty,
  onSelectFile,
  onCreateFile,
  onNewFolder,
  onRenameFolder,
  onMoveFolder,
  onDeleteFolder,
  onMoveDrop,
  fileActions,
}: {
  ref?: Ref<KnowledgeTreeRailHandle>;
  data: KnowledgeList;
  tree: KnowledgeTree;
  selection: KnowledgeSelection;
  queue: UploadQueue;
  replacingFileId: string | null;
  onSelectEmpty: () => void;
  onSelectFile: (fileId: string) => void;
  onCreateFile: (kind: CreateKnowledgeKind, folderId: string | null) => void;
  onNewFolder: (parentId: string | null) => void;
  onRenameFolder: (folder: KnowledgeFolder) => void;
  onMoveFolder: (request: MoveRequest) => void;
  onDeleteFolder: (folder: KnowledgeFolder) => void;
  onMoveDrop: (request: MoveRequest, to: string | null) => Promise<void>;
  fileActions: KnowledgeFileActions;
}) {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [dragged, setDragged] = useState<MoveRequest | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget>(undefined);
  const draggedRef = useRef<MoveRequest | null>(null);
  const openTimer = useRef<{ id: string; timer: number } | null>(null);

  const setOpen = (folderId: string, open: boolean) =>
    setCollapsed((current) => {
      if (current.has(folderId) !== open) return current;
      const next = new Set(current);
      if (open) next.delete(folderId);
      else next.add(folderId);
      try {
        localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]));
      } catch {
        // Ignore storage write failures in private mode.
      }
      return next;
    });

  const openPath = (folderId: string | null) => {
    let current = folderId;
    while (current) {
      setOpen(current, true);
      current = tree.folders.get(current)?.parentId ?? null;
    }
  };

  useImperativeHandle(ref, () => ({ openPath }));

  const target = (folderId: string | null): UploadTarget => ({
    folderId,
    place: folderId ? placeLabel(tree, folderId) : null,
  });

  const canDrop = (to: string | null, item: MoveRequest | null) => {
    if (!item) return true;
    if (to === item.from) return false;
    return !(item.kind === "folder" && tree.isSameOrInside(item.id, to));
  };

  const clearOpenTimer = () => {
    if (openTimer.current) window.clearTimeout(openTimer.current.timer);
    openTimer.current = null;
  };

  const endDrag = () => {
    clearOpenTimer();
    draggedRef.current = null;
    setDragged(null);
    setDropTarget(undefined);
  };

  const targetOf = (event: DragEvent): string | null => {
    const element = (event.target as HTMLElement).closest<HTMLElement>(
      "[data-drop-folder]",
    );
    return element?.dataset.dropFolder || null;
  };

  const onDragOver = (event: DragEvent) => {
    const files = event.dataTransfer.types.includes("Files");
    const item = draggedRef.current;
    if (!files && !item) return;
    const to = targetOf(event);
    if (!canDrop(to, files ? null : item)) {
      clearOpenTimer();
      setDropTarget(undefined);
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = files ? "copy" : "move";
    setDropTarget(to);
    if (to && collapsed.has(to)) {
      if (openTimer.current?.id !== to) {
        clearOpenTimer();
        openTimer.current = {
          id: to,
          timer: window.setTimeout(() => setOpen(to, true), OPEN_ON_HOVER_MS),
        };
      }
    } else {
      clearOpenTimer();
    }
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    const to = targetOf(event);
    const files = Array.from(event.dataTransfer.files);
    const item = draggedRef.current;
    endDrag();
    if (files.length > 0) {
      openPath(to);
      void queue.uploadAll(files, target(to));
    } else if (item && canDrop(to, item)) {
      void onMoveDrop(item, to).then(
        () => openPath(to),
        () => {},
      );
    }
  };

  const startDrag = (event: DragEvent, item: MoveRequest) => {
    draggedRef.current = item;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(ITEM_TYPE, item.id);
    event.dataTransfer.setData("text/plain", item.name);
    requestAnimationFrame(() => setDragged(item));
  };

  const rows = visibleRows(tree, collapsed);
  const dragging = dragged !== null || dropTarget !== undefined;
  const inTarget = (folderId: string | null) =>
    typeof dropTarget === "string" && tree.isSameOrInside(dropTarget, folderId);

  const fileCount = data.files.length;
  const { usage } = data;
  const percent =
    usage.maxCharsTotal > 0
      ? Math.min(100, Math.round((usage.usedChars / usage.maxCharsTotal) * 100))
      : 0;
  const barTone =
    percent >= 95
      ? "bg-destructive"
      : percent >= 80
        ? "bg-amber-500"
        : "bg-primary";

  const directoryMenuItems = (folderId: string | null) => (
    <>
      <NewKnowledgeFileMenuItems
        onSelect={(kind) => onCreateFile(kind, folderId)}
      />
      <DropdownMenuSeparator />
      <DropdownMenuItem
        onClick={() => queue.pick(folderId ? target(folderId) : undefined)}
      >
        <UploadIcon />
        {folderId ? "Subir archivos aquí" : "Subir archivos"}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => onNewFolder(folderId)}>
        <FolderPlusIcon />
        {folderId ? "Nueva subcarpeta" : "Nueva carpeta"}
      </DropdownMenuItem>
    </>
  );

  const rootMenuItems = directoryMenuItems(null);

  return (
    <MotionConfig reducedMotion="user">
      <aside
        aria-label="Archivos de conocimiento"
        className={cn(
          "flex min-h-0 flex-col overflow-hidden transition-shadow lg:w-[272px] lg:shrink-0 lg:border-r lg:border-border/70 2xl:w-[300px]",
          selection.kind === "empty" ? "max-lg:flex-1" : "max-lg:hidden",
          dropTarget === null && "ring-2 ring-primary ring-inset",
        )}
      >
        <ContextMenu>
          <ContextMenuTrigger
            className="flex min-h-0 flex-1 flex-col"
            onDragOver={onDragOver}
            onDragLeave={(event) => {
              if (
                !event.currentTarget.contains(
                  event.relatedTarget as Node | null,
                )
              )
                setDropTarget(undefined);
            }}
            onDrop={onDrop}
          >
            {/* Rail header */}
            <div
              data-drop-folder=""
              className={cn(
                "flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3.5 transition-colors",
                dropTarget === null && "bg-primary/10",
              )}
            >
              {dragging && dropTarget === null ? (
                <span className="truncate text-xs font-medium text-primary">
                  {dragged ? "Mover a la raíz" : "Subir a la raíz"}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={onSelectEmpty}
                  className="truncate font-heading text-sm font-semibold tracking-tight text-foreground transition-colors outline-none hover:text-primary focus-visible:underline"
                >
                  Conocimiento
                </button>
              )}

              <div className="flex shrink-0 items-center gap-0.5">
                <DropdownMenu>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <DropdownMenuTrigger
                          render={
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              className="max-md:size-8"
                              aria-label="Nuevo archivo"
                            />
                          }
                        />
                      }
                    >
                      <FilePlus2Icon />
                    </TooltipTrigger>
                    <TooltipContent>Nuevo archivo</TooltipContent>
                  </Tooltip>
                  <DropdownMenuContent align="end" className="min-w-60">
                    <NewKnowledgeFileMenuItems
                      onSelect={(kind) => onCreateFile(kind, null)}
                    />
                  </DropdownMenuContent>
                </DropdownMenu>

                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        className="max-md:size-8"
                        aria-label="Nueva carpeta"
                        onClick={() => onNewFolder(null)}
                      />
                    }
                  >
                    <FolderPlusIcon />
                  </TooltipTrigger>
                  <TooltipContent>Nueva carpeta</TooltipContent>
                </Tooltip>

                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        className="max-md:size-8"
                        aria-label="Subir archivos"
                        onClick={() => queue.pick()}
                      />
                    }
                  >
                    <UploadIcon />
                  </TooltipTrigger>
                  <TooltipContent>Subir archivos</TooltipContent>
                </Tooltip>
              </div>
            </div>

            <UploadRows queue={queue} compact />

            {/* Tree list */}
            <div
              data-drop-folder=""
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1.5"
            >
              {rows.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center gap-3 px-5 py-10 text-center">
                  <p className="text-xs text-muted-foreground">
                    Todavía no hay archivos ni carpetas.
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2 lg:hidden">
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={<Button type="button" size="sm" />}
                      >
                        <FilePlus2Icon />
                        Nuevo archivo
                        <ChevronDownIcon className="size-3.5 opacity-80" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="min-w-60">
                        <NewKnowledgeFileMenuItems
                          onSelect={(kind) => onCreateFile(kind, null)}
                        />
                      </DropdownMenuContent>
                    </DropdownMenu>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => queue.pick()}
                    >
                      <UploadIcon />
                      Subir archivos
                    </Button>
                  </div>
                </div>
              ) : (
                <ul className="group/tree flex flex-col">
                  <AnimatePresence initial={false}>
                    {rows.map((row) => {
                      const folderId = rowFolder(row);
                      const highlighted = inTarget(folderId);
                      const depth = Math.min(row.depth, 6);
                      const indentStyle = {
                        paddingLeft: `${ROW_BASE_PAD_PX + depth * INDENT_STEP_PX}px`,
                      } satisfies CSSProperties;

                      if (row.kind === "empty") {
                        return (
                          <motion.li
                            key={`empty-${row.folderId}`}
                            {...rowMotion}
                            className="relative overflow-hidden px-1.5"
                          >
                            <IndentGuides depth={depth} />
                            <ContextMenu>
                              <ContextMenuTrigger
                                data-drop-folder={row.folderId}
                                style={{
                                  paddingLeft: `${ROW_BASE_PAD_PX + depth * INDENT_STEP_PX + 20}px`,
                                }}
                                className={cn(
                                  "flex h-7 items-center rounded-lg pr-2 text-xs text-muted-foreground/80 italic transition-colors data-popup-open:bg-muted/80",
                                  highlighted && "bg-primary/5",
                                )}
                              >
                                <span className="truncate">Carpeta vacía</span>
                              </ContextMenuTrigger>
                              <ContextMenuContent className="min-w-60">
                                {directoryMenuItems(row.folderId)}
                              </ContextMenuContent>
                            </ContextMenu>
                          </motion.li>
                        );
                      }

                      if (row.kind === "folder") {
                        const { folder } = row;
                        const open = !collapsed.has(folder.id);
                        const stats = tree.stats(folder.id);
                        const isTarget = dropTarget === folder.id;
                        const item: MoveRequest = {
                          kind: "folder",
                          id: folder.id,
                          name: folder.name,
                          from: folder.parentId,
                        };
                        const folderMenuItems = (
                          <>
                            {directoryMenuItems(folder.id)}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              onClick={() => onRenameFolder(folder)}
                            >
                              <PencilIcon />
                              Renombrar
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={() => onMoveFolder(item)}
                            >
                              <ArrowRightLeftIcon />
                              Mover a…
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              variant="destructive"
                              onClick={() => onDeleteFolder(folder)}
                            >
                              <Trash2Icon />
                              Eliminar
                            </DropdownMenuItem>
                          </>
                        );

                        return (
                          <motion.li
                            key={folder.id}
                            {...rowMotion}
                            className="relative overflow-hidden px-1.5"
                          >
                            <IndentGuides depth={depth} />
                            <ContextMenu>
                              <ContextMenuTrigger
                                data-drop-folder={folder.id}
                                draggable
                                onDragStart={(event) => startDrag(event, item)}
                                onDragEnd={endDrag}
                                style={indentStyle}
                                className={cn(
                                  "group relative flex h-8 items-center gap-1.5 rounded-lg pr-1 text-[13px] transition-colors hover:bg-muted/80 data-popup-open:bg-muted/80",
                                  highlighted &&
                                    "bg-primary/5 hover:bg-primary/5",
                                  isTarget && "ring-2 ring-primary ring-inset",
                                  dragged?.id === folder.id && "opacity-50",
                                )}
                              >
                                <button
                                  type="button"
                                  aria-expanded={open}
                                  onClick={() => setOpen(folder.id, !open)}
                                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left outline-none after:absolute after:inset-0 focus-visible:underline"
                                >
                                  <ChevronRightIcon
                                    aria-hidden
                                    className={cn(
                                      "size-3.5 shrink-0 text-muted-foreground transition-transform",
                                      open && "rotate-90",
                                    )}
                                  />
                                  <span className="flex min-w-0 flex-1 items-center gap-2">
                                    {open ? (
                                      <FolderOpenIcon className="size-4 shrink-0 text-primary" />
                                    ) : (
                                      <FolderIcon className="size-4 shrink-0 text-primary" />
                                    )}
                                    <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                                      {folder.name}
                                    </span>
                                  </span>
                                </button>

                                {stats.files > 0 ? (
                                  <span className="shrink-0 pr-0.5 text-[11px] text-muted-foreground tabular-nums lg:group-hover:hidden">
                                    {formatNumber(stats.files)}
                                  </span>
                                ) : null}

                                <div className="relative z-10 shrink-0 lg:opacity-0 lg:group-focus-within:opacity-100 lg:group-hover:opacity-100 lg:has-data-popup-open:opacity-100">
                                  <DropdownMenu>
                                    <DropdownMenuTrigger
                                      render={
                                        <Button
                                          type="button"
                                          variant="ghost"
                                          size="icon-xs"
                                          className="size-7 max-md:size-8"
                                          aria-label={`Acciones para la carpeta ${folder.name}`}
                                        />
                                      }
                                    >
                                      <EllipsisIcon className="size-3.5" />
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent
                                      align="end"
                                      className="min-w-60"
                                    >
                                      {folderMenuItems}
                                    </DropdownMenuContent>
                                  </DropdownMenu>
                                </div>
                              </ContextMenuTrigger>
                              <ContextMenuContent className="min-w-60">
                                {folderMenuItems}
                              </ContextMenuContent>
                            </ContextMenu>
                          </motion.li>
                        );
                      }

                      const { file } = row;
                      const active =
                        selection.kind === "file" &&
                        selection.fileId === file.id;
                      const attachOnly = isAttachOnly(file);
                      const isReplacing = replacingFileId === file.id;
                      const item: MoveRequest = {
                        kind: "file",
                        id: file.id,
                        name: file.name,
                        from: file.folderId,
                      };
                      const fileMenuItems = (
                        <KnowledgeFileMenuItems
                          file={file}
                          actions={fileActions}
                        />
                      );

                      return (
                        <motion.li
                          key={file.id}
                          {...rowMotion}
                          className="relative overflow-hidden px-1.5"
                        >
                          <IndentGuides depth={depth} />
                          <ContextMenu>
                            <ContextMenuTrigger
                              data-drop-folder={file.folderId ?? ""}
                              draggable
                              onDragStart={(event) => startDrag(event, item)}
                              onDragEnd={endDrag}
                              style={indentStyle}
                              title={
                                file.description
                                  ? `${file.name}\n${file.description}`
                                  : file.name
                              }
                              className={cn(
                                "group relative flex items-center gap-1.5 rounded-lg pr-1 text-[13px] transition-colors",
                                file.description ? "min-h-8 py-1.5" : "h-8",
                                active
                                  ? "bg-accent font-medium text-foreground"
                                  : "text-foreground/85 hover:bg-muted/80 data-popup-open:bg-muted/80",
                                highlighted &&
                                  !active &&
                                  "bg-primary/5 hover:bg-primary/5",
                                dragged?.id === file.id && "opacity-50",
                              )}
                            >
                              <button
                                type="button"
                                aria-current={active ? "page" : undefined}
                                onClick={() => onSelectFile(file.id)}
                                className={cn(
                                  "flex min-w-0 flex-1 gap-1.5 text-left outline-none after:absolute after:inset-0 focus-visible:underline",
                                  file.description
                                    ? "items-start"
                                    : "items-center",
                                )}
                              >
                                <span
                                  aria-hidden
                                  className="size-3.5 shrink-0"
                                />
                                <span
                                  className={cn(
                                    "flex min-w-0 flex-1 gap-2",
                                    file.description
                                      ? "items-start"
                                      : "items-center",
                                  )}
                                >
                                  <FormatIcon
                                    format={file.format}
                                    className={cn(
                                      "size-4 shrink-0",
                                      file.description && "mt-px",
                                    )}
                                  />
                                  <span className="flex min-w-0 flex-1 flex-col">
                                    <span className="truncate leading-tight">
                                      {file.name}
                                    </span>
                                    {file.description ? (
                                      <span className="mt-0.5 truncate text-[11px] leading-tight font-normal text-muted-foreground">
                                        {file.description}
                                      </span>
                                    ) : null}
                                  </span>
                                </span>
                              </button>

                              {isReplacing ? (
                                <Spinner className="size-3.5 shrink-0 text-muted-foreground" />
                              ) : attachOnly ? (
                                <span
                                  title="Solo adjuntable"
                                  className="flex shrink-0 items-center text-amber-600 dark:text-amber-400"
                                >
                                  <PaperclipIcon className="size-3" />
                                </span>
                              ) : file.visibility === "public" ? (
                                <span
                                  title="Público"
                                  className="flex shrink-0 items-center text-emerald-600 dark:text-emerald-400"
                                >
                                  <GlobeIcon className="size-3" />
                                </span>
                              ) : null}

                              <div className="relative z-10 shrink-0 lg:opacity-0 lg:group-focus-within:opacity-100 lg:group-hover:opacity-100 lg:has-data-popup-open:opacity-100">
                                <DropdownMenu>
                                  <DropdownMenuTrigger
                                    render={
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon-xs"
                                        className="size-7 max-md:size-8"
                                        aria-label={`Acciones para ${file.name}`}
                                      />
                                    }
                                  >
                                    <EllipsisIcon className="size-3.5" />
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent
                                    align="end"
                                    className="min-w-52"
                                  >
                                    {fileMenuItems}
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              </div>
                            </ContextMenuTrigger>
                            <ContextMenuContent className="min-w-52">
                              {fileMenuItems}
                            </ContextMenuContent>
                          </ContextMenu>
                        </motion.li>
                      );
                    })}
                  </AnimatePresence>
                </ul>
              )}
            </div>

            {/* Compact usage footer */}
            <Tooltip>
              <TooltipTrigger
                render={
                  <div className="flex h-12 shrink-0 flex-col justify-center border-t border-border/70 px-3.5" />
                }
              >
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                  <span>
                    {formatNumber(fileCount)}{" "}
                    {fileCount === 1 ? "archivo" : "archivos"}
                  </span>
                  <span>
                    {formatNumber(usage.usedChars)} /{" "}
                    {formatNumber(usage.maxCharsTotal)}
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label="Espacio usado en el conocimiento"
                  aria-valuenow={percent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted"
                >
                  <div
                    className={cn(
                      "h-full rounded-full transition-[width]",
                      barTone,
                    )}
                    style={{ width: `${percent}%` }}
                  />
                </div>
              </TooltipTrigger>
              <TooltipContent>
                Máximo por archivo: {formatNumber(usage.maxCharsPerFile)}{" "}
                caracteres · {formatBytes(usage.maxFileBytes)}
              </TooltipContent>
            </Tooltip>
          </ContextMenuTrigger>
          <ContextMenuContent className="min-w-60">
            {rootMenuItems}
          </ContextMenuContent>
        </ContextMenu>
      </aside>
    </MotionConfig>
  );
}
