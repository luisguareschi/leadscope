"use client";

import * as React from "react";
import { Dialog as SheetPrimitive } from "@base-ui/react/dialog";
import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer";
import { cn } from "cn";

import { Button } from "@/components/ui/button";
import { XIcon } from "lucide-react";

const SheetSwipeContext = React.createContext(false);

function Sheet({
  swipeDirection,
  onOpenChange,
  ...props
}: Omit<SheetPrimitive.Root.Props, "onOpenChange"> & {
  swipeDirection?: "down";
  onOpenChange?: (open: boolean) => void;
}) {
  const swipeable = swipeDirection === "down";
  const handleOpenChange = React.useCallback(
    (open: boolean) => {
      onOpenChange?.(open);
    },
    [onOpenChange],
  );

  if (swipeable) {
    return (
      <SheetSwipeContext.Provider value>
        <DrawerPrimitive.Root
          swipeDirection="down"
          onOpenChange={handleOpenChange}
          {...(props as DrawerPrimitive.Root.Props)}
        />
      </SheetSwipeContext.Provider>
    );
  }

  return (
    <SheetSwipeContext.Provider value={false}>
      <SheetPrimitive.Root onOpenChange={handleOpenChange} {...props} />
    </SheetSwipeContext.Provider>
  );
}

function SheetTrigger({ ...props }: SheetPrimitive.Trigger.Props) {
  const swipeable = React.useContext(SheetSwipeContext);
  if (swipeable) {
    return (
      <DrawerPrimitive.Trigger
        data-slot="sheet-trigger"
        {...(props as DrawerPrimitive.Trigger.Props)}
      />
    );
  }
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}

function SheetClose({ ...props }: SheetPrimitive.Close.Props) {
  const swipeable = React.useContext(SheetSwipeContext);
  if (swipeable) {
    return (
      <DrawerPrimitive.Close
        data-slot="sheet-close"
        {...(props as DrawerPrimitive.Close.Props)}
      />
    );
  }
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />;
}

function SheetPortal({ ...props }: SheetPrimitive.Portal.Props) {
  const swipeable = React.useContext(SheetSwipeContext);
  if (swipeable) {
    return (
      <DrawerPrimitive.Portal
        data-slot="sheet-portal"
        {...(props as DrawerPrimitive.Portal.Props)}
      />
    );
  }
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />;
}

function SheetOverlay({ className, ...props }: SheetPrimitive.Backdrop.Props) {
  const swipeable = React.useContext(SheetSwipeContext);
  if (swipeable) {
    return (
      <DrawerPrimitive.Backdrop
        data-slot="sheet-overlay"
        className={cn(
          "fixed inset-0 z-50 bg-black/30 opacity-[calc(1-var(--drawer-swipe-progress,0))] transition-opacity duration-350 ease-[cubic-bezier(0.32,0.72,0,1)] supports-backdrop-filter:backdrop-blur-xs dark:bg-black/60 data-swiping:duration-0 data-starting-style:opacity-0 data-ending-style:opacity-0 data-ending-style:duration-[calc(var(--drawer-swipe-strength,1)*300ms)]",
          className,
        )}
        {...(props as DrawerPrimitive.Backdrop.Props)}
      />
    );
  }

  return (
    <SheetPrimitive.Backdrop
      data-slot="sheet-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-black/30 transition-opacity duration-150 supports-backdrop-filter:backdrop-blur-xs dark:bg-black/60 data-ending-style:opacity-0 data-starting-style:opacity-0",
        className,
      )}
      {...props}
    />
  );
}

function SheetContent({
  className,
  children,
  side = "right",
  showCloseButton = true,
  ...props
}: SheetPrimitive.Popup.Props & {
  side?: "top" | "right" | "bottom" | "left";
  showCloseButton?: boolean;
}) {
  const swipeable = React.useContext(SheetSwipeContext);

  if (swipeable) {
    return (
      <DrawerPrimitive.Portal>
        <SheetOverlay />
        <DrawerPrimitive.Viewport className="fixed inset-0 z-50 flex items-end justify-center">
          <DrawerPrimitive.Popup
            data-slot="sheet-content"
            data-side="bottom"
            className="relative flex max-h-[85dvh] w-full flex-col rounded-t-2xl border-t bg-popover bg-clip-padding pb-[max(1rem,var(--safe-bottom))] text-sm text-popover-foreground shadow-lg outline-none [transform:translateY(var(--drawer-swipe-movement-y,0px))] transition-transform duration-350 ease-[cubic-bezier(0.32,0.72,0,1)] after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-20 after:bg-popover data-swiping:transition-none data-starting-style:[transform:translateY(100%)] data-ending-style:[transform:translateY(100%)] data-ending-style:duration-[calc(var(--drawer-swipe-strength,1)*300ms)]"
            {...(props as DrawerPrimitive.Popup.Props)}
          >
            <div
              aria-hidden
              className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-muted-foreground/30"
            />
            <DrawerPrimitive.Content
              className={cn(
                "flex min-h-0 flex-1 flex-col gap-4 overflow-hidden",
                className,
              )}
            >
              {children}
            </DrawerPrimitive.Content>
            {showCloseButton && (
              <DrawerPrimitive.Close
                data-slot="sheet-close"
                render={
                  <Button
                    variant="ghost"
                    className="absolute top-4 right-4 max-md:top-3 max-md:right-3 max-md:size-10"
                    size="icon-sm"
                  />
                }
              >
                <XIcon />
                <span className="sr-only">Close</span>
              </DrawerPrimitive.Close>
            )}
          </DrawerPrimitive.Popup>
        </DrawerPrimitive.Viewport>
      </DrawerPrimitive.Portal>
    );
  }

  return (
    <SheetPortal>
      <SheetOverlay />
      <SheetPrimitive.Popup
        data-slot="sheet-content"
        data-side={side}
        className={cn(
          "fixed z-50 flex flex-col gap-4 bg-popover bg-clip-padding text-sm text-popover-foreground shadow-lg transition duration-200 ease-in-out data-ending-style:opacity-0 data-starting-style:opacity-0 data-[side=bottom]:inset-x-0 data-[side=bottom]:bottom-0 data-[side=bottom]:h-auto data-[side=bottom]:border-t data-[side=bottom]:data-ending-style:translate-y-10 data-[side=bottom]:data-starting-style:translate-y-10 data-[side=left]:inset-y-0 data-[side=left]:left-0 data-[side=left]:h-full data-[side=left]:w-3/4 data-[side=left]:border-r data-[side=left]:data-ending-style:-translate-x-10 data-[side=left]:data-starting-style:-translate-x-10 data-[side=right]:inset-y-0 data-[side=right]:right-0 data-[side=right]:h-full data-[side=right]:w-3/4 data-[side=right]:border-l data-[side=right]:data-ending-style:translate-x-10 data-[side=right]:data-starting-style:translate-x-10 data-[side=top]:inset-x-0 data-[side=top]:top-0 data-[side=top]:h-auto data-[side=top]:border-b data-[side=top]:data-ending-style:-translate-y-10 data-[side=top]:data-starting-style:-translate-y-10 data-[side=left]:sm:max-w-sm data-[side=right]:sm:max-w-sm",
          // iPhone safe areas: notch, home indicator and landscape sides.
          "data-[side=left]:pt-[var(--header-safe-top)] data-[side=left]:pb-[var(--safe-bottom)] data-[side=left]:pl-[var(--safe-left)] data-[side=right]:pt-[var(--header-safe-top)] data-[side=right]:pr-[var(--safe-right)] data-[side=right]:pb-[var(--safe-bottom)] data-[side=top]:pt-[var(--header-safe-top)] data-[side=bottom]:max-h-[85dvh] data-[side=bottom]:overflow-hidden data-[side=bottom]:rounded-t-2xl data-[side=bottom]:pb-[max(1rem,var(--safe-bottom))]",
          className,
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <SheetPrimitive.Close
            data-slot="sheet-close"
            render={
              <Button
                variant="ghost"
                // Same centre on phones, with a 40px touch target.
                className={cn(
                  "absolute right-4 max-md:right-3 max-md:size-10",
                  side === "bottom"
                    ? "top-4 max-md:top-3"
                    : "top-[calc(1rem+var(--header-safe-top))] max-md:top-[calc(0.75rem+var(--header-safe-top))]",
                )}
                size="icon-sm"
              />
            }
          >
            <XIcon />
            <span className="sr-only">Close</span>
          </SheetPrimitive.Close>
        )}
      </SheetPrimitive.Popup>
    </SheetPortal>
  );
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("flex flex-col gap-1.5 p-4", className)}
      {...props}
    />
  );
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn("mt-auto flex flex-col gap-2 p-4", className)}
      {...props}
    />
  );
}

function SheetTitle({ className, ...props }: SheetPrimitive.Title.Props) {
  const swipeable = React.useContext(SheetSwipeContext);
  const titleClass = cn(
    "font-heading font-semibold text-foreground",
    className,
  );
  if (swipeable) {
    return (
      <DrawerPrimitive.Title
        data-slot="sheet-title"
        className={titleClass}
        {...(props as DrawerPrimitive.Title.Props)}
      />
    );
  }
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={titleClass}
      {...props}
    />
  );
}

function SheetDescription({
  className,
  ...props
}: SheetPrimitive.Description.Props) {
  const swipeable = React.useContext(SheetSwipeContext);
  const descriptionClass = cn("text-sm text-muted-foreground", className);
  if (swipeable) {
    return (
      <DrawerPrimitive.Description
        data-slot="sheet-description"
        className={descriptionClass}
        {...(props as DrawerPrimitive.Description.Props)}
      />
    );
  }
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={descriptionClass}
      {...props}
    />
  );
}

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
};
