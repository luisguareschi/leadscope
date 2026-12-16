"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  BotIcon,
  CheckCheckIcon,
  CheckIcon,
  CircleAlertIcon,
  ContactIcon,
  DownloadIcon,
  EyeIcon,
  FileIcon,
  ImageIcon,
  LayoutTemplateIcon,
  MapPinIcon,
  MicIcon,
  SmartphoneIcon,
  StickerIcon,
  UserRoundIcon,
  VideoIcon,
} from "lucide-react";
import { toast } from "sonner";
import {
  MediaPreviewDialog,
  mediaPreviewKind,
  type MediaPreviewItem,
} from "@/components/knowledge/file-preview-dialog";
import { formatDayLabel, formatTime } from "@/lib/format";
import { useFetchBlob } from "@/lib/queries";
import { operatorName } from "@/lib/thread-status";
import { cn } from "@/lib/utils";
import type { ChatMessage, ThreadNote } from "@/lib/types";
import { renderWhatsapp } from "@/lib/whatsapp-format";
import { NoteMarker } from "./thread-note";

const TYPE_META: Record<string, { label: string; icon: React.ReactNode }> = {
  audio: { label: "Audio", icon: <MicIcon /> },
  image: { label: "Imagen", icon: <ImageIcon /> },
  video: { label: "Video", icon: <VideoIcon /> },
  document: { label: "Documento", icon: <FileIcon /> },
  sticker: { label: "Sticker", icon: <StickerIcon /> },
  location: { label: "Ubicación", icon: <MapPinIcon /> },
  contacts: { label: "Contacto", icon: <ContactIcon /> },
  template: { label: "Plantilla de bienvenida", icon: <LayoutTemplateIcon /> },
  unavailable: { label: "Mensaje no disponible", icon: <CircleAlertIcon /> },
  unsupported: { label: "Mensaje no compatible", icon: <CircleAlertIcon /> },
};

function emptyPlaceholder(
  message: ChatMessage,
  hasMeta: boolean,
): string | null {
  if (message.body || message.media) return null;
  if (message.type === "unavailable") {
    return "WhatsApp no pudo entregar el contenido.";
  }
  if (message.type === "unsupported") {
    return "Formato no compatible con la API de WhatsApp.";
  }
  if (message.type === "image") {
    return message.imported ? null : "No se pudo cargar la imagen.";
  }
  return hasMeta ? null : "(sin texto)";
}

function MessageMedia({
  threadId,
  message,
  right,
  onPreview,
}: {
  threadId: string;
  message: ChatMessage;
  right: boolean;
  onPreview: (item: MediaPreviewItem) => void;
}) {
  const fetchBlob = useFetchBlob();
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const media = message.media;
  const hasMedia = Boolean(media);
  const previewKind = media ? mediaPreviewKind(media) : null;
  const isImage = previewKind === "image";
  const path = `/internal/threads/${threadId}/messages/${message.id}/media`;

  useEffect(() => {
    if (!hasMedia || !isImage) return;
    let active = true;
    let objectUrl: string | null = null;
    void fetchBlob(path)
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setImageUrl(objectUrl);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [hasMedia, isImage, fetchBlob, path]);

  if (!media) return null;

  const openPreview = () => {
    onPreview({
      id: message.id,
      name:
        media.fileName ??
        (previewKind === "pdf" ? "Documento.pdf" : "Imagen adjunta"),
      mimeType: previewKind === "pdf" ? "application/pdf" : media.mimeType,
      downloadPath: path,
      description: previewKind === "pdf" ? "Documento PDF" : "Imagen",
    });
  };

  const download = async () => {
    setDownloading(true);
    try {
      const blob = await fetchBlob(path);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = media.fileName ?? "archivo";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5_000);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "No se pudo descargar el archivo.",
      );
    } finally {
      setDownloading(false);
    }
  };

  if (isImage && imageUrl) {
    return (
      <div className="mb-1.5 overflow-hidden rounded-xl">
        <button
          type="button"
          onClick={openPreview}
          className="block cursor-pointer rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          title={`Ver ${media.fileName ?? "imagen"}`}
          aria-label={`Ver vista previa de ${media.fileName ?? "imagen adjunta"}`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageUrl}
            alt={media.fileName ?? "Imagen adjunta"}
            className="max-h-64 max-w-full rounded-xl object-contain transition-opacity hover:opacity-90"
          />
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => (previewKind ? openPreview() : void download())}
      disabled={!previewKind && downloading}
      aria-label={
        previewKind
          ? `Ver vista previa de ${media.fileName ?? "archivo"}`
          : `Descargar ${media.fileName ?? "archivo"}`
      }
      className={cn(
        "mb-1.5 flex w-full cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium transition-opacity hover:opacity-85",
        right
          ? "bg-white/15 text-bubble-foreground"
          : "bg-muted text-foreground",
      )}
    >
      <FileIcon className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">
        {media.fileName ?? "Archivo adjunto"}
      </span>
      {previewKind ? (
        <EyeIcon className="size-3.5 shrink-0 opacity-80" />
      ) : (
        <DownloadIcon className="size-3.5 shrink-0 opacity-75" />
      )}
    </button>
  );
}

function DeliveryStatus({ status }: { status: string | null }) {
  if (status === "failed") {
    return (
      <span className="inline-flex items-center gap-1 text-destructive">
        <CircleAlertIcon className="size-3.5" />
        No enviado
      </span>
    );
  }
  if (status === "read")
    return (
      <CheckCheckIcon className="size-3.5 text-[#00a87e]" aria-label="Leído" />
    );
  if (status === "delivered")
    return <CheckCheckIcon className="size-3.5" aria-label="Entregado" />;
  return <CheckIcon className="size-3.5" aria-label="Enviado" />;
}

function Bubble({
  threadId,
  message,
  first,
  continued,
  showDelivery,
  rightSide,
  onPreview,
}: {
  threadId?: string;
  message: ChatMessage;
  /** The conversation's first message: the only place the form welcome can be. */
  first: boolean;
  /** Same side as the message before it: tighter spacing, no tail. */
  continued: boolean;
  showDelivery: boolean;
  rightSide: ChatMessage["direction"];
  onPreview: (item: MediaPreviewItem) => void;
}) {
  const outbound = message.direction === "outbound";
  // The right side is "ours": the accent bubble. The panel's own messages, or the lead's in the test chat.
  const right = message.direction === rightSide;
  const meta =
    message.type === "text"
      ? null
      : message.type === "audio" && message.body
        ? { label: "Nota de voz (transcripción)", icon: <MicIcon /> }
        : // The form welcome opens the conversation and nobody sent it. A person's template, an
          // imported one, or the automatic follow-up after 24 hours is just "Plantilla".
          message.type === "template" &&
            (!first || message.sentBy || message.imported)
          ? { label: "Plantilla", icon: <LayoutTemplateIcon /> }
          : TYPE_META[message.type];
  const placeholder = emptyPlaceholder(message, Boolean(meta));
  return (
    <div
      className={cn(
        "flex max-w-[85%] flex-col gap-1 sm:max-w-[70%]",
        right ? "items-end self-end" : "items-start self-start",
        continued ? "mt-2" : "mt-4",
      )}
    >
      <div
        className={cn(
          "rounded-[20px] px-4 py-2.5 text-sm leading-relaxed",
          right
            ? "bg-bubble text-bubble-foreground"
            : "bg-card ring-1 ring-border/60 dark:bg-secondary dark:ring-0",
          !continued && (right ? "rounded-tr-md" : "rounded-tl-md"),
          message.status === "failed" &&
            "ring-2 ring-destructive/60 dark:ring-2",
        )}
      >
        {meta ? (
          <div
            className={cn(
              "mb-1 flex items-center gap-1.5 text-xs font-medium [&_svg]:size-3.5",
              right ? "opacity-80" : "text-muted-foreground",
            )}
          >
            {meta.icon}
            {meta.label}
          </div>
        ) : null}
        {threadId && message.media ? (
          <MessageMedia
            threadId={threadId}
            message={message}
            right={right}
            onPreview={onPreview}
          />
        ) : null}
        {message.body ? (
          <p className="wrap-break-word whitespace-pre-wrap">
            {renderWhatsapp(message.body)}
          </p>
        ) : null}
        {placeholder ? (
          <p
            className={cn(
              "italic",
              right ? "opacity-80" : "text-muted-foreground",
            )}
          >
            {placeholder}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-x-1 px-1 text-[11px] text-muted-foreground tabular-nums">
        {outbound ? (
          <Author sentBy={message.sentBy} imported={message.imported} />
        ) : null}
        {formatTime(message.sentAt)}
        {outbound && showDelivery ? (
          <DeliveryStatus status={message.status} />
        ) : null}
      </div>
      {message.status === "failed" && message.error ? (
        <p className="max-w-full px-1 text-right text-[11px] wrap-break-word text-destructive">
          {message.error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Who wrote an outbound message: the assistant, a person in the panel, someone in the company's
 * WhatsApp Business App, or (imported from Kapso history) someone outside the panel.
 */
function Author({
  sentBy,
  imported,
}: {
  sentBy: ChatMessage["sentBy"];
  imported?: boolean;
}) {
  if (!sentBy && imported) {
    return (
      <span className="inline-flex items-center gap-1">
        <UserRoundIcon className="size-3" />
        Enviado fuera del panel ·
      </span>
    );
  }
  if (!sentBy) {
    return (
      <span className="inline-flex items-center gap-1">
        <BotIcon className="size-3" />
        Asistente ·
      </span>
    );
  }
  if (sentBy.kind === "whatsapp_app") {
    return (
      <span
        className="inline-flex items-center gap-1 font-medium text-foreground/80"
        title="Enviado desde la app de WhatsApp Business"
      >
        <SmartphoneIcon className="size-3" />
        Enviado desde WhatsApp Business ·
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-1 font-medium text-foreground/80"
      title={sentBy.email}
    >
      <UserRoundIcon className="size-3" />
      Enviado por{" "}
      {sentBy.support
        ? `${sentBy.email} (administrador)`
        : operatorName(sentBy.email)}{" "}
      ·
    </span>
  );
}

type TimelineItem =
  | { kind: "message"; at: string; message: ChatMessage }
  | { kind: "note"; at: string; note: ThreadNote };

const NO_NOTES: ThreadNote[] = [];

/** Messages and internal notes in the order they happened. */
function timeline(
  messages: ChatMessage[],
  notes: ThreadNote[],
): TimelineItem[] {
  const items: TimelineItem[] = [
    ...messages.map((message) => ({
      kind: "message" as const,
      at: message.sentAt,
      message,
    })),
    ...notes.map((note) => ({
      kind: "note" as const,
      at: note.createdAt,
      note,
    })),
  ];
  return items.sort(
    (a, b) => new Date(a.at).getTime() - new Date(b.at).getTime(),
  );
}

export function ChatTranscript({
  threadId,
  messages,
  notes = NO_NOTES,
  onNoteOpen,
  after,
  children,
  showDelivery = true,
  rightSide = "outbound",
}: {
  threadId?: string;
  messages: ChatMessage[];
  /** Where the team wrote internal notes, as small markers between the messages. */
  notes?: ThreadNote[];
  /** Shows a note in the Lead panel when its marker is clicked. */
  onNoteOpen?: (noteId: string) => void;
  /**
   * Which direction sits on the right. The panel writes as the company, so outbound by default;
   * in the test chat the person plays the lead, so their (inbound) messages go right.
   */
  rightSide?: ChatMessage["direction"];
  /** WhatsApp's sent/delivered/read ticks. The test chat sends nothing, so it has none. */
  showDelivery?: boolean;
  /** Shown under a message's bubble (the test chat's notes). */
  after?: (message: ChatMessage) => React.ReactNode;
  /** Shown after the last message (the test chat's "Escribiendo…"). */
  children?: React.ReactNode;
}) {
  const bottom = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<MediaPreviewItem | null>(null);
  const items = useMemo(() => timeline(messages, notes), [messages, notes]);
  const count = items.length;
  // A reply can replace "Escribiendo…" in the same render that adds it, leaving the count as is.
  const trailing = Boolean(children);

  // Scroll only the transcript's own box: scrollIntoView would also move the page.
  useEffect(() => {
    const scroller = bottom.current?.closest("[data-chat-scroll]");
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }, [threadId, count, trailing]);

  const days = items.map((item) => formatDayLabel(item.at));
  const firstMessageId = items.find(
    (item): item is Extract<TimelineItem, { kind: "message" }> =>
      item.kind === "message",
  )?.message.id;
  return (
    <>
      <div className="flex flex-col px-3 pt-2 pb-5 lg:px-5">
        {items.map((item, index) => {
          const day = days[index]!;
          const showDay = index === 0 || days[index - 1] !== day;
          const previous = items[index - 1];
          const key =
            item.kind === "note" ? `note-${item.note.id}` : item.message.id;
          return (
            <Fragment key={key}>
              {showDay ? (
                <div className="mt-5 mb-1 flex justify-center">
                  <span className="rounded-full bg-card px-3 py-1 text-xs font-medium text-muted-foreground ring-1 ring-border/60 dark:bg-secondary dark:ring-0">
                    {day}
                  </span>
                </div>
              ) : null}
              {item.kind === "note" ? (
                <NoteMarker note={item.note} onOpen={onNoteOpen} />
              ) : (
                <>
                  <Bubble
                    threadId={threadId}
                    message={item.message}
                    first={item.message.id === firstMessageId}
                    continued={
                      !showDay &&
                      previous?.kind === "message" &&
                      previous.message.direction === item.message.direction
                    }
                    showDelivery={showDelivery}
                    rightSide={rightSide}
                    onPreview={setPreview}
                  />
                  {after?.(item.message)}
                </>
              )}
            </Fragment>
          );
        })}
        {children}
        <div ref={bottom} />
      </div>
      <MediaPreviewDialog item={preview} onClose={() => setPreview(null)} />
    </>
  );
}
