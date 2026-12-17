"use client";

import * as React from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer";
import { cn } from "cn";

import { Button } from "@/components/ui/button";
import { useIsMobile } from "@/hooks/use-mobile";
import { XIcon } from "lucide-react";

type DialogMode = "dialog" | "drawer";

const DialogModeContext = React.createContext<DialogMode>("dialog");

function Dialog({
  mobileVariant = "drawer",
  onOpenChange,
  ...props
}: Omit<DialogPrimitive.Root.Props, "onOpenChange"> & {
  mobileVariant?: "drawer" | "dialog";
  onOpenChange?: (open: boolean) => void;
}) {
  const isMobile = useIsMobile();
  const desiredMode: DialogMode =
    isMobile && mobileVariant === "drawer" ? "drawer" : "dialog";
  const isOpen = Boolean(props.open);
  const [latchedMode, setLatchedMode] = React.useState<DialogMode>(desiredMode);
  const [prevOpen, setPrevOpen] = React.useState(isOpen);

  if (isOpen !== prevOpen) {
    setPrevOpen(isOpen);
    if (isOpen) setLatchedMode(desiredMode);
  }

  const mode: DialogMode = props.open === undefined ? desiredMode : latchedMode;

  const handleOpenChange = React.useCallback(
    (open: boolean) => {
      onOpenChange?.(open);
    },
    [onOpenChange],
  );

  if (mode === "drawer") {
    return (
      <DialogModeContext.Provider value="drawer">
        <DrawerPrimitive.Root
          swipeDirection="down"
          onOpenChange={handleOpenChange}
          {...(props as DrawerPrimitive.Root.Props)}
        />
      </DialogModeContext.Provider>
    );
  }

  return (
    <DialogModeContext.Provider value="dialog">
      <DialogPrimitive.Root onOpenChange={handleOpenChange} {...props} />
    </DialogModeContext.Provider>
  );
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  const mode = React.useContext(DialogModeContext);
  if (mode === "drawer") {
    return (
      <DrawerPrimitive.Trigger
        data-slot="dialog-trigger"
        {...(props as DrawerPrimitive.Trigger.Props)}
      />
    );
  }
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
  const mode = React.useContext(DialogModeContext);
  if (mode === "drawer") {
    return (
      <DrawerPrimitive.Portal
        data-slot="dialog-portal"
        {...(props as DrawerPrimitive.Portal.Props)}
      />
    );
  }
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  const mode = React.useContext(DialogModeContext);
  if (mode === "drawer") {
    return (
      <DrawerPrimitive.Close
        data-slot="dialog-close"
        {...(props as DrawerPrimitive.Close.Props)}
      />
    );
  }
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay({
  className,
  ...props
}: DialogPrimitive.Backdrop.Props) {
  const mode = React.useContext(DialogModeContext);
  if (mode === "drawer") {
    return (
      <DrawerPrimitive.Backdrop
        data-slot="dialog-overlay"
        className={cn(
          "fixed inset-0 isolate z-50 bg-black/30 opacity-[calc(1-var(--drawer-swipe-progress,0))] transition-opacity duration-350 ease-[cubic-bezier(0.32,0.72,0,1)] supports-backdrop-filter:backdrop-blur-sm dark:bg-black/60 data-swiping:duration-0 data-starting-style:opacity-0 data-ending-style:opacity-0 data-ending-style:duration-[calc(var(--drawer-swipe-strength,1)*300ms)]",
          className,
        )}
        {...(props as DrawerPrimitive.Backdrop.Props)}
      />
    );
  }

  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-black/30 duration-100 supports-backdrop-filter:backdrop-blur-sm dark:bg-black/60 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        className,
      )}
      {...props}
    />
  );
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: DialogPrimitive.Popup.Props & {
  showCloseButton?: boolean;
}) {
  const mode = React.useContext(DialogModeContext);

  if (mode === "drawer") {
    return (
      <DrawerPrimitive.Portal>
        <DialogOverlay />
        <DrawerPrimitive.Viewport className="fixed inset-0 z-50 flex items-end justify-center">
          <DrawerPrimitive.Popup
            data-slot="dialog-content"
            className="relative flex max-h-[90dvh] w-full flex-col rounded-t-2xl bg-popover text-sm text-popover-foreground shadow-2xl shadow-black/25 ring-1 ring-foreground/8 outline-none [transform:translateY(var(--drawer-swipe-movement-y,0px))] transition-transform duration-350 ease-[cubic-bezier(0.32,0.72,0,1)] after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-20 after:bg-popover dark:ring-white/8 data-swiping:transition-none data-starting-style:[transform:translateY(100%)] data-ending-style:[transform:translateY(100%)] data-ending-style:duration-[calc(var(--drawer-swipe-strength,1)*300ms)]"
            {...(props as DrawerPrimitive.Popup.Props)}
          >
            <div
              aria-hidden
              className="mx-auto mt-2.5 mb-1 h-1 w-10 shrink-0 rounded-full bg-muted-foreground/30"
            />
            <DrawerPrimitive.Content
              className={cn(
                "relative flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain px-5 pt-2 pb-[max(1.25rem,var(--safe-bottom))]",
                className,
                "max-w-none!",
              )}
            >
              {children}
              {showCloseButton && (
                <DrawerPrimitive.Close
                  data-slot="dialog-close"
                  render={
                    <Button
                      variant="ghost"
                      className="absolute top-1.5 right-3 size-10"
                      size="icon-sm"
                    />
                  }
                >
                  <XIcon />
                  <span className="sr-only">Close</span>
                </DrawerPrimitive.Close>
              )}
            </DrawerPrimitive.Content>
          </DrawerPrimitive.Popup>
        </DrawerPrimitive.Viewport>
      </DrawerPrimitive.Portal>
    );
  }

  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        className={cn(
          "fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100dvh-2rem-var(--safe-top)-var(--safe-bottom))] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-6 overflow-y-auto rounded-2xl bg-popover p-6 text-sm text-popover-foreground shadow-2xl shadow-black/20 ring-1 ring-foreground/8 duration-100 outline-none sm:max-w-md dark:ring-white/8 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          className,
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            render={
              <Button
                variant="ghost"
                // Same centre on phones, with a 40px touch target.
                className="absolute top-4 right-4 max-md:top-3 max-md:right-3 max-md:size-10"
                size="icon-sm"
              />
            }
          >
            <XIcon />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Popup>
    </DialogPortal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  const mode = React.useContext(DialogModeContext);
  return (
    <div
      data-slot="dialog-header"
      className={cn(
        "flex flex-col gap-2",
        mode === "drawer" && "pr-8",
        className,
      )}
      {...props}
    />
  );
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean;
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className,
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogClose render={<Button variant="outline" />}>Close</DialogClose>
      )}
    </div>
  );
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  const mode = React.useContext(DialogModeContext);
  const titleClass = cn(
    "font-heading text-lg leading-tight font-semibold tracking-tight",
    className,
  );
  if (mode === "drawer") {
    return (
      <DrawerPrimitive.Title
        data-slot="dialog-title"
        className={titleClass}
        {...(props as DrawerPrimitive.Title.Props)}
      />
    );
  }
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={titleClass}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props) {
  const mode = React.useContext(DialogModeContext);
  const descriptionClass = cn(
    "text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
    className,
  );
  if (mode === "drawer") {
    return (
      <DrawerPrimitive.Description
        data-slot="dialog-description"
        className={descriptionClass}
        {...(props as DrawerPrimitive.Description.Props)}
      />
    );
  }
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={descriptionClass}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
};
