"use client";

import {
  useRef,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  BoldIcon,
  Code2Icon,
  Heading1Icon,
  Heading2Icon,
  Heading3Icon,
  ItalicIcon,
  ListIcon,
  ListOrderedIcon,
  PenLineIcon,
} from "lucide-react";
import { cn } from "cn";
import { InstructionsRichEditor } from "@/components/settings/instructions-rich-editor";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  parseStoredEditorMode,
  type InstructionsEditorMode,
} from "@/lib/instructions-editor-commands";
import {
  toggleLinePrefix,
  toggleWrap,
  type MarkdownEdit,
  type MarkdownLineKind,
  type MarkdownMarker,
} from "@/lib/markdown-format";

const VIEW_KEY = "leadscope:instructions-view";
const VIEW_EVENT = "leadscope:instructions-view";
const DEFAULT_MODE: InstructionsEditorMode = "visual";

/** This visit's choice, including when localStorage refuses the write. */
let sessionView: InstructionsEditorMode | null = null;

function subscribeView(onChange: () => void) {
  window.addEventListener(VIEW_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(VIEW_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function readStoredView(): InstructionsEditorMode | null {
  if (sessionView) return sessionView;
  try {
    return parseStoredEditorMode(localStorage.getItem(VIEW_KEY));
  } catch {
    return null;
  }
}

function writeStoredView(view: InstructionsEditorMode) {
  sessionView = view;
  try {
    localStorage.setItem(VIEW_KEY, view);
  } catch {
    // Private mode or a full disk: the choice still applies for this visit.
  }
  window.dispatchEvent(new Event(VIEW_EVENT));
}

const noSubscription = () => () => {};

/** Browser-persisted editor mode shared across Instrucciones and Conocimiento. */
export function useMarkdownEditorMode(): [
  InstructionsEditorMode,
  (next: InstructionsEditorMode) => void,
] {
  const mode = useSyncExternalStore(
    subscribeView,
    () => readStoredView() ?? DEFAULT_MODE,
    () => DEFAULT_MODE,
  );
  return [mode, writeStoredView];
}

export function useIsMac(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => /Mac|iPhone|iPad/.test(navigator.userAgent),
    () => false,
  );
}

type FormatAction = {
  label: string;
  icon: ReactNode;
  sample: string;
  shortcut?: string;
} & ({ wrap: MarkdownMarker } | { line: MarkdownLineKind });

const FORMATS: FormatAction[] = [
  {
    wrap: "**",
    label: "Negrita",
    shortcut: "b",
    sample: "**texto**",
    icon: <BoldIcon />,
  },
  {
    wrap: "_",
    label: "Cursiva",
    shortcut: "i",
    sample: "_texto_",
    icon: <ItalicIcon />,
  },
  {
    line: "h1",
    label: "Título 1",
    sample: "# texto",
    icon: <Heading1Icon />,
  },
  {
    line: "h2",
    label: "Título 2",
    sample: "## texto",
    icon: <Heading2Icon />,
  },
  {
    line: "h3",
    label: "Título 3",
    sample: "### texto",
    icon: <Heading3Icon />,
  },
  {
    line: "bullet",
    label: "Lista",
    sample: "- texto",
    icon: <ListIcon />,
  },
  {
    line: "numbered",
    label: "Lista numerada",
    sample: "1. texto",
    icon: <ListOrderedIcon />,
  },
];

export function MarkdownEditorSurface({
  id,
  value,
  onChange,
  mode,
  onModeChange,
  maxLength,
  ariaInvalid,
  ariaLabel,
  modeTabsAriaLabel = "Modo del editor",
  toolbarAriaLabel = "Formato del documento",
  visualPlaceholder = "Escribe el contenido del documento o usa / para dar formato…",
  paragraphPlaceholder = "Escribe / para insertar bloques…",
  markdownPlaceholder = "## Título\nEscribe el contenido en Markdown…",
  minHeightClassName = "min-h-80",
  canvasClassName,
  textareaClassName,
  portalContainer,
  layout = "stacked",
  documentHeader,
  scrollContainerClassName,
}: {
  id: string;
  value: string;
  onChange: (markdown: string) => void;
  mode: InstructionsEditorMode;
  onModeChange: (next: InstructionsEditorMode) => void;
  maxLength?: number;
  ariaInvalid?: boolean;
  ariaLabel: string;
  modeTabsAriaLabel?: string;
  toolbarAriaLabel?: string;
  visualPlaceholder?: string;
  paragraphPlaceholder?: string;
  markdownPlaceholder?: string;
  minHeightClassName?: string;
  canvasClassName?: string;
  textareaClassName?: string;
  portalContainer?: HTMLElement | null;
  layout?: "stacked" | "scroll-sheet";
  documentHeader?: ReactNode;
  scrollContainerClassName?: string;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const isMac = useIsMac();

  const shortcutLabel = (key: string) =>
    `${isMac ? "⌘" : "Ctrl+"}${key.toUpperCase()}`;

  const apply = (
    edit: (current: string, start: number, end: number) => MarkdownEdit,
  ) => {
    const element = input.current;
    if (!element) return;
    const next = edit(
      element.value,
      element.selectionStart ?? 0,
      element.selectionEnd ?? 0,
    );
    onChange(next.value);
    requestAnimationFrame(() => {
      element.focus();
      element.setSelectionRange(next.start, next.end);
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey)
      return;
    const key = event.key.toLowerCase();
    if (key !== "b" && key !== "i") return;
    event.preventDefault();
    apply((current, start, end) =>
      toggleWrap(current, start, end, key === "b" ? "**" : "_"),
    );
  };

  const modeTabs = (
    <Tabs
      value={mode}
      onValueChange={(next) => {
        if (next === "visual" || next === "markdown") onModeChange(next);
      }}
      className="w-fit shrink-0"
    >
      <TabsList aria-label={modeTabsAriaLabel} className="h-8!">
        <TabsTrigger
          value="visual"
          type="button"
          className="px-2.5 text-[13px]"
        >
          <PenLineIcon />
          Editor
        </TabsTrigger>
        <TabsTrigger
          value="markdown"
          type="button"
          className="px-2.5 text-[13px]"
        >
          <Code2Icon />
          Markdown
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );

  if (mode === "visual") {
    return (
      <InstructionsRichEditor
        value={value}
        onChange={onChange}
        ariaInvalid={ariaInvalid}
        headerLeading={modeTabs}
        isMac={isMac}
        emptyPlaceholder={visualPlaceholder}
        paragraphPlaceholder={paragraphPlaceholder}
        ariaLabel={ariaLabel}
        toolbarAriaLabel={toolbarAriaLabel}
        minHeightClassName={minHeightClassName}
        canvasClassName={canvasClassName}
        portalContainer={portalContainer}
        layout={layout}
        documentHeader={documentHeader}
        scrollContainerClassName={scrollContainerClassName}
      />
    );
  }

  const isScrollSheet = layout === "scroll-sheet";

  return (
    <>
      <div
        className={cn(
          "flex flex-wrap items-center gap-2 border-b border-border/70 py-2",
          isScrollSheet ? "shrink-0 px-4" : "px-3",
        )}
      >
        {modeTabs}
        <div
          role="toolbar"
          aria-label={toolbarAriaLabel}
          className="ml-auto flex max-w-full flex-wrap items-center gap-0.5"
        >
          {FORMATS.map((format) => {
            const shortcut = format.shortcut
              ? shortcutLabel(format.shortcut)
              : null;
            return (
              <Tooltip key={format.label}>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      className="max-md:size-9 md:max-lg:size-8"
                      aria-label={
                        shortcut
                          ? `${format.label} (${shortcut})`
                          : format.label
                      }
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() =>
                        apply((current, start, end) =>
                          "wrap" in format
                            ? toggleWrap(current, start, end, format.wrap)
                            : toggleLinePrefix(
                                current,
                                start,
                                end,
                                format.line,
                              ),
                        )
                      }
                    />
                  }
                >
                  {format.icon}
                </TooltipTrigger>
                <TooltipContent>
                  {format.label}
                  {shortcut ? ` · ${shortcut}` : null}
                  {" · "}
                  <span className="font-mono">{format.sample}</span>
                </TooltipContent>
              </Tooltip>
            );
          })}
        </div>
      </div>
      {isScrollSheet ? (
        <div
          className={cn(
            "min-h-0 flex-1 overflow-y-auto px-5 py-6 sm:px-8",
            scrollContainerClassName,
          )}
        >
          <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col">
            {documentHeader}
            <label htmlFor={id} className="sr-only">
              {ariaLabel}
            </label>
            <textarea
              ref={input}
              id={id}
              value={value}
              maxLength={maxLength}
              aria-invalid={ariaInvalid ? true : undefined}
              placeholder={markdownPlaceholder}
              className={cn(
                "field-sizing-content block min-h-80 w-full flex-1 resize-none bg-transparent p-0 font-mono text-base leading-relaxed outline-none md:text-sm placeholder:text-muted-foreground",
                textareaClassName,
              )}
              onChange={(event) => onChange(event.target.value)}
              onKeyDown={onKeyDown}
            />
          </div>
        </div>
      ) : (
        <>
          <label htmlFor={id} className="sr-only">
            {ariaLabel}
          </label>
          <textarea
            ref={input}
            id={id}
            value={value}
            maxLength={maxLength}
            aria-invalid={ariaInvalid ? true : undefined}
            placeholder={markdownPlaceholder}
            className={cn(
              "field-sizing-content block w-full resize-none bg-transparent px-5 py-4 font-mono text-base leading-relaxed outline-none md:text-[13px] placeholder:text-muted-foreground",
              minHeightClassName,
              textareaClassName,
            )}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={onKeyDown}
          />
        </>
      )}
    </>
  );
}
