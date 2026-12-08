"use client";

import { useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { LockIcon, PencilIcon, StickyNoteIcon, Trash2Icon } from "lucide-react";
import { cn } from "cn";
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
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { formatDateTime, formatDayLabel, formatTime } from "@/lib/format";
import {
  useCreateThreadNote,
  useDeleteThreadNote,
  useMe,
  useUpdateThreadNote,
} from "@/lib/queries";
import { operatorName } from "@/lib/thread-status";
import type { ThreadNote } from "@/lib/types";

/** Mirrors the backend's limit for one note. */
export const NOTE_MAX_CHARS = 4000;

const TOUCH_QUERY = "(hover: none) and (pointer: coarse)";

function subscribeTouch(onChange: () => void) {
  const query = window.matchMedia(TOUCH_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** A phone keyboard has no Shift+Enter: there Enter is a new line and the button saves. */
function useTouchInput(): boolean {
  return useSyncExternalStore(
    subscribeTouch,
    () => window.matchMedia(TOUCH_QUERY).matches,
    () => false,
  );
}

const iconButton = "text-muted-foreground hover:text-foreground";

export function noteAuthor(author: ThreadNote["author"]): string {
  return author.support
    ? `${author.email} (administrador)`
    : operatorName(author.email);
}

const noteElementId = (noteId: string) => `thread-note-${noteId}`;

/**
 * Scrolls the Lead panel to a note and briefly tints it. The caller first makes the panel visible
 * (below lg it sits on its own tab).
 */
export function revealNote(noteId: string) {
  let attempts = 0;
  const findAndScroll = () => {
    const element = document.getElementById(noteElementId(noteId));
    if (!element) {
      if (attempts < 8) {
        attempts += 1;
        requestAnimationFrame(findAndScroll);
      }
      return;
    }
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)")
      .matches;
    element.scrollIntoView({
      block: "center",
      behavior: smooth ? "smooth" : "auto",
    });
    // A brief tint that fades out (the card's transition), never a border that reads as editing.
    element.dataset.highlight = "true";
    window.setTimeout(() => delete element.dataset.highlight, 1200);
  };
  requestAnimationFrame(() => requestAnimationFrame(findAndScroll));
}

/** Where a note was written in the conversation; the note itself lives in the Lead panel. */
export function NoteMarker({
  note,
  onOpen,
}: {
  note: ThreadNote;
  onOpen?: (noteId: string) => void;
}) {
  const label = (
    <>
      <StickyNoteIcon className="size-3 shrink-0" />
      <span className="truncate">
        {noteAuthor(note.author)} dejó una nota interna
      </span>
      <span aria-hidden>·</span>
      <span className="shrink-0 tabular-nums">
        {formatTime(note.createdAt)}
      </span>
    </>
  );
  const className =
    "inline-flex max-w-full items-center gap-1.5 rounded-full bg-card px-3 py-1 text-xs text-muted-foreground ring-1 ring-border/60 dark:bg-secondary dark:ring-0";
  return (
    <div className="mt-4 flex justify-center">
      {onOpen ? (
        <button
          type="button"
          className={cn(
            className,
            "transition-colors hover:text-foreground hover:ring-border focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none dark:hover:bg-secondary/70",
          )}
          title="Ver la nota en el panel del lead"
          onClick={() => onOpen(note.id)}
        >
          {label}
        </button>
      ) : (
        <span className={className}>{label}</span>
      )}
    </div>
  );
}

/** One note in the Lead panel. Its author (or a platform admin in support access) can change it. */
function NoteCard({ threadId, note }: { threadId: string; note: ThreadNote }) {
  const me = useMe();
  const update = useUpdateThreadNote(threadId);
  const remove = useDeleteThreadNote(threadId);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(note.body);
  const [confirming, setConfirming] = useState(false);

  const canManage =
    me.data?.supportAccess === true ||
    Boolean(
      me.data?.operator &&
      me.data.operator.email.toLowerCase() === note.author.email.toLowerCase(),
    );
  const edited =
    new Date(note.updatedAt).getTime() - new Date(note.createdAt).getTime() >
    1000;
  const text = draft.trim();
  const tooLong = text.length > NOTE_MAX_CHARS;
  const canSave =
    text.length > 0 && !tooLong && text !== note.body && !update.isPending;

  const cancelEditing = () => {
    if (update.isPending) return;
    setEditing(false);
  };

  const save = () => {
    if (!canSave) return;
    update.mutate(
      { noteId: note.id, body: text },
      {
        onSuccess: () => {
          setEditing(false);
          toast.success("Nota interna actualizada.");
        },
        onError: (error) => toast.error(error.message),
      },
    );
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      cancelEditing();
    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      save();
    }
  };

  return (
    <li
      id={noteElementId(note.id)}
      aria-label="Nota interna"
      className="flex scroll-m-4 flex-col gap-1 rounded-xl bg-muted/60 px-3 py-2.5 ring-1 ring-border/60 transition-colors duration-700 data-highlight:bg-primary/10 dark:bg-secondary/60 dark:ring-0 dark:data-highlight:bg-primary/20"
    >
      <header className="flex min-h-6 items-center gap-1.5 text-xs text-muted-foreground">
        <span
          className="truncate font-semibold text-foreground"
          title={note.author.email}
        >
          {noteAuthor(note.author)}
        </span>
        <span aria-hidden>·</span>
        <span
          className="shrink-0 tabular-nums"
          title={formatDateTime(note.createdAt)}
        >
          {formatDayLabel(note.createdAt)}, {formatTime(note.createdAt)}
        </span>
        {edited ? (
          <span
            className="shrink-0"
            title={`Editada el ${formatDateTime(note.updatedAt)}`}
          >
            · editada
          </span>
        ) : null}
        {canManage && !editing ? (
          <span className="-mr-1.5 ml-auto flex shrink-0 items-center">
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className={iconButton}
              aria-label="Editar nota"
              onClick={() => {
                setDraft(note.body);
                setEditing(true);
              }}
            >
              <PencilIcon />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className={iconButton}
              aria-label="Eliminar nota"
              onClick={() => setConfirming(true)}
            >
              <Trash2Icon />
            </Button>
          </span>
        ) : null}
      </header>
      {editing ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <Textarea
            autoFocus
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            disabled={update.isPending}
            aria-label="Texto de la nota"
            aria-invalid={tooLong ? true : undefined}
            className="max-h-60 min-h-20 resize-none bg-card"
          />
          <div className="flex items-center justify-end gap-2">
            <span
              className={cn(
                "mr-auto text-[11px] text-muted-foreground tabular-nums",
                tooLong && "text-destructive",
              )}
            >
              {text.length} / {NOTE_MAX_CHARS}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={iconButton}
              disabled={update.isPending}
              onClick={cancelEditing}
            >
              Cancelar
            </Button>
            <Button type="submit" size="sm" disabled={!canSave}>
              {update.isPending ? <Spinner /> : null}
              Guardar
            </Button>
          </div>
        </form>
      ) : (
        <p className="text-sm leading-relaxed wrap-break-word whitespace-pre-wrap">
          {note.body}
        </p>
      )}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar esta nota interna?</AlertDialogTitle>
            <AlertDialogDescription>
              Se eliminará para todo tu equipo. No se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>
              Cancelar
            </AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(note.id, {
                  onSuccess: () => {
                    setConfirming(false);
                    toast.success("Nota interna eliminada.");
                  },
                  onError: (error) => toast.error(error.message),
                })
              }
            >
              {remove.isPending ? <Spinner /> : null}
              Eliminar
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

/** Writes a new note. Works with the 24 h window closed, and never pauses the bot. */
function NoteInput({ threadId }: { threadId: string }) {
  const create = useCreateThreadNote(threadId);
  const touch = useTouchInput();
  const [draft, setDraft] = useState("");
  const text = draft.trim();
  const tooLong = text.length > NOTE_MAX_CHARS;
  const canSave = text.length > 0 && !tooLong && !create.isPending;

  const submit = () => {
    if (!canSave) return;
    create.mutate(text, {
      onSuccess: () => {
        setDraft("");
        toast.success("Nota interna guardada.");
      },
      onError: (error) => toast.error(error.message),
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && !event.shiftKey && !touch) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Textarea
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={onKeyDown}
        rows={2}
        enterKeyHint={touch ? "enter" : "done"}
        aria-label="Nueva nota interna"
        aria-invalid={tooLong ? true : undefined}
        placeholder="Escribe una nota para tu equipo…"
        className="max-h-48 min-h-16 resize-none"
      />
      <div className="flex items-center justify-between gap-3">
        <p className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <LockIcon className="size-3.5 shrink-0" />
          {tooLong ? (
            <span className="text-destructive tabular-nums">
              {text.length} / {NOTE_MAX_CHARS} caracteres
            </span>
          ) : (
            <span className="truncate">
              Solo tu equipo la ve.
              <span className="max-lg:hidden"> No se envía al lead.</span>
            </span>
          )}
        </p>
        <Button type="submit" size="sm" disabled={!canSave}>
          {create.isPending ? <Spinner /> : null}
          Guardar nota
        </Button>
      </div>
    </form>
  );
}

/** The team's internal notes on the lead, newest first, with a box to add one. */
export function ThreadNotes({
  threadId,
  notes,
}: {
  threadId: string;
  notes: ThreadNote[];
}) {
  const newestFirst = [...notes].reverse();
  return (
    <div className="flex flex-col gap-3">
      <NoteInput threadId={threadId} />
      {newestFirst.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {newestFirst.map((note) => (
            <NoteCard key={note.id} threadId={threadId} note={note} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}
