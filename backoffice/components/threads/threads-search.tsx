"use client";

import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { SearchIcon } from "lucide-react";
import { cn } from "cn";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";

const noSubscription = () => () => {};
const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform);

export type ThreadsSearchSize = "default" | "compact" | "mobile";

const SIZE_STYLES: Record<
  ThreadsSearchSize,
  { group: string; icon?: string; input?: string; showShortcut: boolean }
> = {
  default: {
    group: "h-10 bg-card ring-1 ring-border/60 dark:bg-secondary dark:ring-0",
    showShortcut: true,
  },
  compact: {
    group:
      "h-8.5 bg-muted/60 ring-1 ring-border/50 dark:bg-secondary/80 dark:ring-0",
    icon: "size-3.5",
    input: "text-[13px]",
    showShortcut: false,
  },
  mobile: {
    group:
      "h-9.5 bg-muted/60 ring-1 ring-border/50 dark:bg-secondary/80 dark:ring-0",
    showShortcut: false,
  },
};

/**
 * Conversaciones' search by name, username, BSUID, or phone (the `q` param): it filters as you
 * type, ⌘K / Ctrl+K focuses it, and Escape clears it.
 */
export function ThreadsSearch({
  search,
  onSearch,
  size = "default",
  placeholder = "Buscar por nombre, usuario o teléfono",
  className,
}: {
  search: string;
  onSearch: (q: string) => void;
  size?: ThreadsSearchSize;
  placeholder?: string;
  className?: string;
}) {
  const [value, setValue] = useState(search);
  const [synced, setSynced] = useState(search);
  const mac = useSyncExternalStore(noSubscription, isMac, () => false);
  const input = useRef<HTMLInputElement>(null);
  const styles = SIZE_STYLES[size];

  // The URL changed elsewhere (back/forward, a link with ?q=).
  if (synced !== search) {
    setSynced(search);
    if (value.trim() !== search) setValue(search);
  }

  const commitSearch = useEffectEvent((next: string) => {
    if (next !== search) onSearch(next);
  });

  useEffect(() => {
    const timer = setTimeout(() => {
      commitSearch(value.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [value]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        if (!input.current || input.current.offsetParent === null) return;
        if (document.querySelector('[role="dialog"], [role="alertdialog"]')) {
          return;
        }
        event.preventDefault();
        input.current.focus();
        input.current.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <form
      role="search"
      className={className}
      onSubmit={(event) => event.preventDefault()}
    >
      <InputGroup className={cn("rounded-full", styles.group)}>
        <InputGroupAddon>
          <SearchIcon className={styles.icon} />
        </InputGroupAddon>
        <InputGroupInput
          ref={input}
          type="search"
          placeholder={placeholder}
          aria-label="Buscar conversaciones por nombre, usuario o teléfono"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setValue("");
              if (search !== "") onSearch("");
              event.currentTarget.blur();
            }
          }}
          className={cn(
            "[&::-webkit-search-cancel-button]:hidden",
            styles.input,
          )}
        />
        {styles.showShortcut ? (
          <InputGroupAddon align="inline-end" className="max-lg:hidden">
            <kbd className="flex h-5 items-center gap-0.5 rounded-md bg-background/70 px-1.5 font-sans text-[11px] font-medium text-muted-foreground dark:bg-white/8">
              {mac ? "⌘" : "Ctrl"} K
            </kbd>
          </InputGroupAddon>
        ) : null}
      </InputGroup>
    </form>
  );
}
