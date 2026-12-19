"use client";

import { useRef, useState } from "react";
import { Popover } from "@base-ui/react/popover";
import {
  EmojiPicker,
  getEmojiDetails,
  type EmojiPickerListCategoryHeaderProps,
  type EmojiPickerListEmojiProps,
  type EmojiPickerListRowProps,
} from "frimousse";
import { SearchIcon, SmileIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const RECENT_KEY = "leadscope:recent-emojis";
const MAX_RECENT = 8;
const EMOJI_VERSION = 16;

function readRecent(): string[] {
  try {
    const stored: unknown = JSON.parse(
      window.localStorage.getItem(RECENT_KEY) ?? "[]",
    );
    if (!Array.isArray(stored)) return [];
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const item of stored) {
      if (typeof item !== "string" || item === "" || seen.has(item)) continue;
      seen.add(item);
      unique.push(item);
      if (unique.length === MAX_RECENT) break;
    }
    return unique;
  } catch {
    return [];
  }
}

function writeRecent(recent: string[]) {
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
  } catch {}
}

function CategoryHeader({
  category,
  ...props
}: EmojiPickerListCategoryHeaderProps) {
  return (
    <div
      className="bg-popover/95 px-2.5 pt-2 pb-1 text-[11px] font-medium text-muted-foreground backdrop-blur-xs"
      {...props}
    >
      {category.label}
    </div>
  );
}

function Row({ children, ...props }: EmojiPickerListRowProps) {
  return (
    <div className="scroll-my-1.5 px-2" {...props}>
      {children}
    </div>
  );
}

function Emoji({ emoji, ...props }: EmojiPickerListEmojiProps) {
  return (
    <button
      type="button"
      className="flex h-9 w-1/8 shrink-0 items-center justify-center rounded-lg text-xl transition-colors data-active:bg-accent"
      {...props}
    >
      {emoji.emoji}
    </button>
  );
}

export type EmojiPickerPopoverProps = {
  disabled: boolean;
  size: "icon-xs" | "icon-sm";
  className?: string;
  tooltip?: boolean;
  onSelect: (emoji: string) => void;
  onOpenStart?: () => void;
};

type CloseReason = "pick" | "outside" | "dismiss";

export function EmojiPickerPopover({
  disabled,
  size,
  className,
  tooltip = false,
  onSelect,
  onOpenStart,
}: EmojiPickerPopoverProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [recent, setRecent] = useState<string[]>([]);
  const closeReasonRef = useRef<CloseReason>("dismiss");

  if (disabled && open) {
    setOpen(false);
  }

  const handleOpenChange = (
    next: boolean,
    eventDetails: Popover.Root.ChangeEventDetails,
  ) => {
    if (next) {
      if (disabled) return;
      closeReasonRef.current = "dismiss";
      onOpenStart?.();
      setSearch("");
      setRecent(readRecent());
      setOpen(true);
      return;
    }
    if (
      eventDetails.reason === "outside-press" ||
      eventDetails.reason === "focus-out"
    ) {
      closeReasonRef.current = "outside";
    }
    setOpen(false);
  };

  const pick = (emoji: string) => {
    const next = [emoji, ...recent.filter((item) => item !== emoji)].slice(
      0,
      MAX_RECENT,
    );
    setRecent(next);
    writeRecent(next);
    closeReasonRef.current = "pick";
    setOpen(false);
    onSelect(emoji);
  };

  const trigger = (
    <Popover.Trigger
      disabled={disabled}
      render={
        <Button
          type="button"
          variant="ghost"
          size={size}
          className={className}
          aria-label="Insertar emoji"
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
        />
      }
    >
      <SmileIcon />
    </Popover.Trigger>
  );

  return (
    <Popover.Root open={open} onOpenChange={handleOpenChange}>
      {tooltip ? (
        <Tooltip disabled={disabled || open}>
          <TooltipTrigger render={trigger} />
          <TooltipContent>Emojis</TooltipContent>
        </Tooltip>
      ) : (
        trigger
      )}
      <Popover.Portal>
        <Popover.Positioner
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          className="isolate z-50"
        >
          <Popover.Popup
            aria-label="Selector de emojis"
            finalFocus={() => closeReasonRef.current === "dismiss"}
            className="max-h-(--available-height) w-80 max-w-[calc(100vw-24px)] origin-(--transform-origin) overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-xl ring-1 shadow-black/10 ring-foreground/8 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 dark:shadow-black/40 dark:ring-white/8"
          >
            <EmojiPicker.Root
              locale="es"
              emojiVersion={EMOJI_VERSION}
              columns={8}
              onEmojiSelect={({ emoji }) => pick(emoji)}
              className="isolate flex h-[min(22rem,55dvh,var(--available-height))] w-full flex-col"
            >
              <div className="p-2 pb-1.5">
                <label className="flex h-9 items-center gap-2 rounded-lg bg-input px-2.5 text-muted-foreground focus-within:ring-2 focus-within:ring-ring/40">
                  <SearchIcon className="size-4 shrink-0" />
                  <EmojiPicker.Search
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Buscar emoji…"
                    aria-label="Buscar emoji"
                    className="min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground sm:text-sm [&::-webkit-search-cancel-button]:hidden"
                  />
                </label>
              </div>
              {recent.length > 0 && search.trim() === "" ? (
                <div className="flex flex-col gap-0.5 px-2 pb-1">
                  <span className="px-0.5 text-[11px] font-medium text-muted-foreground">
                    Recientes
                  </span>
                  <div className="grid grid-cols-8">
                    {recent.map((emoji) => {
                      const label = getEmojiDetails(emoji, {
                        locale: "es",
                        emojiVersion: EMOJI_VERSION,
                      })?.label;
                      return (
                        <button
                          key={emoji}
                          type="button"
                          aria-label={label}
                          title={label}
                          className="flex h-9 w-full items-center justify-center rounded-lg text-xl transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50"
                          style={{ fontFamily: "var(--frimousse-emoji-font)" }}
                          onClick={() => pick(emoji)}
                        >
                          {emoji}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
              <EmojiPicker.Viewport className="relative min-h-0 flex-1 outline-none">
                <EmojiPicker.Loading className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-muted-foreground">
                  <Spinner className="size-4" />
                  Cargando emojis…
                </EmojiPicker.Loading>
                <EmojiPicker.Empty className="absolute inset-0 flex items-center justify-center px-4 text-center text-sm text-muted-foreground">
                  {({ search: query }) =>
                    query
                      ? `No se encontraron emojis para "${query}".`
                      : "No se encontraron emojis."
                  }
                </EmojiPicker.Empty>
                <EmojiPicker.List
                  className="pb-1.5 select-none"
                  components={{ CategoryHeader, Row, Emoji }}
                />
              </EmojiPicker.Viewport>
              <div className="flex items-center justify-between gap-2 border-t border-border/70 px-2.5 py-1.5">
                <EmojiPicker.ActiveEmoji>
                  {({ emoji }) =>
                    emoji ? (
                      <span className="flex min-w-0 items-center gap-2 text-sm">
                        <span
                          className="text-lg"
                          style={{ fontFamily: "var(--frimousse-emoji-font)" }}
                        >
                          {emoji.emoji}
                        </span>
                        <span className="truncate text-muted-foreground">
                          {emoji.label}
                        </span>
                      </span>
                    ) : (
                      <span className="text-sm text-muted-foreground">
                        Elige un emoji
                      </span>
                    )
                  }
                </EmojiPicker.ActiveEmoji>
                <EmojiPicker.SkinToneSelector
                  aria-label="Cambiar tono de piel"
                  title="Cambiar tono de piel"
                  style={{ fontFamily: "var(--frimousse-emoji-font)" }}
                  className="flex size-7 shrink-0 items-center justify-center rounded-md text-base transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50"
                />
              </div>
            </EmojiPicker.Root>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
