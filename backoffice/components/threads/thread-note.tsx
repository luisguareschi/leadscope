"use client";

import { useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { PencilIcon, StickyNoteIcon, Trash2Icon } from "lucide-react";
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
import { formatDateTime, formatTime } from "@/lib/format";
import { useDeleteThreadNote, useMe, useUpdateThreadNote } from "@/lib/queries";
import { operatorName } from "@/lib/thread-status";
import type { ThreadNote } from "@/lib/types";

/** Mirrors the backend's limit for one note. */
export const NOTE_MAX_CHARS = 4000;

const iconButton =
  "text-amber-800/80 hover:bg-amber-200/60 hover:text-amber-950 dark:text-amber-200/70 dark:hover:bg-amber-500/15 dark:hover:text-amber-100";

function noteAuthor(author: ThreadNote["author"]): string {
  return author.support
    ? `${author.email} (administrador)`
    : operatorName(author.email);
}

/**
 * An internal note in the conversation: a centered amber card, never a chat bubble, so nobody
 * mistakes it for something the lead wrote or received. Its author (or a platform admin in
 * support access) can edit or delete it.
 */
export function ThreadNoteCard({
  threadId,
  note,
}: {
  threadId: string;
  note: ThreadNote;
}) {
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

  const startEditing = () => {
    setDraft(note.body);
    setEditing(true);
  };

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

  const onFormKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.nativeEvent.isComposing || update.isPending) return;
    if (event.key === "Escape") {
      event.preventDefault();
      cancelEditing();
    }
  };

  const onTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      save();
    }
  };

  return (
    <div className="mt-4 flex justify-center">
      <article
        aria-label="Nota interna"
        className="flex w-full max-w-xl flex-col gap-1.5 rounded-2xl bg-amber-50/90 px-4 py-3 text-amber-950 ring-1 ring-amber-300/70 dark:bg-amber-950/35 dark:text-amber-100 dark:ring-amber-500/30"
      >
        <header className="flex min-h-6 items-center gap-1.5 text-xs">
          <StickyNoteIcon className="size-3.5 shrink-0" />
          <span className="shrink-0 font-semibold">Nota interna</span>
          <span className="flex min-w-0 items-center gap-1.5 text-amber-800/80 dark:text-amber-200/70">
            <span aria-hidden>·</span>
            <span className="truncate" title={note.author.email}>
              {noteAuthor(note.author)}
            </span>
            <span aria-hidden>·</span>
            <span className="shrink-0 tabular-nums">
              {formatTime(note.createdAt)}
            </span>
            {edited ? (
              <span
                className="shrink-0"
                title={`Editada el ${formatDateTime(note.updatedAt)}`}
              >
                · editada
              </span>
            ) : null}
          </span>
          {canManage && !editing ? (
            <span className="-mr-1.5 ml-auto flex shrink-0 items-center">
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className={iconButton}
                aria-label="Editar nota"
                onClick={startEditing}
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
            onKeyDown={onFormKeyDown}
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            <Textarea
              autoFocus
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={onTextareaKeyDown}
              disabled={update.isPending}
              aria-label="Texto de la nota"
              aria-invalid={tooLong ? true : undefined}
              className="max-h-60 min-h-20 resize-none border-amber-300/80 bg-white/80 text-foreground dark:border-amber-500/30 dark:bg-black/25"
            />
            <div className="flex items-center justify-end gap-2">
              <span
                className={cn(
                  "mr-auto text-[11px] text-amber-800/80 tabular-nums dark:text-amber-200/70",
                  tooLong && "text-destructive dark:text-destructive",
                )}
              >
                {text.length} / {NOTE_MAX_CHARS}
                <span className="max-lg:hidden">
                  {" "}
                  · Ctrl/Cmd+Enter para guardar · Esc cancela
                </span>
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
      </article>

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
    </div>
  );
}
