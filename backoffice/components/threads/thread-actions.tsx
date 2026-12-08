"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import {
  EllipsisVerticalIcon,
  PauseIcon,
  PlayIcon,
  Trash2Icon,
} from "lucide-react";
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
import { useDeleteThread } from "@/lib/queries";
import type { Thread } from "@/lib/types";
import { useThreadActionWithToast } from "./use-thread-action";

export function ThreadActions({
  thread,
  returnHref = "/threads",
}: {
  thread: Thread;
  returnHref?: string;
}) {
  const router = useRouter();
  const { run, pending } = useThreadActionWithToast(thread.id);
  const remove = useDeleteThread();
  const [confirming, setConfirming] = useState(false);

  return (
    <div className="flex items-center gap-1">
      {thread.paused ? (
        <Button
          variant="outline"
          size="sm"
          className="max-lg:hidden"
          onClick={() => run("resume")}
          disabled={pending !== null}
        >
          {pending === "resume" ? <Spinner /> : <PlayIcon />}
          Reanudar asistente
        </Button>
      ) : (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="outline"
                size="sm"
                className="max-lg:hidden"
                onClick={() => run("pause")}
                disabled={pending !== null}
              />
            }
          >
            {pending === "pause" ? <Spinner /> : <PauseIcon />}
            Pausar asistente
          </TooltipTrigger>
          <TooltipContent className="max-w-64">
            Pausa el asistente si vas a atender esta conversación por tu cuenta.
          </TooltipContent>
        </Tooltip>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              className="max-lg:-mr-1.5 max-lg:size-10"
              aria-label="Más acciones"
            />
          }
        >
          <EllipsisVerticalIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          {/* Below lg the pause button lives here instead of in the header. */}
          <DropdownMenuItem
            className="lg:hidden"
            disabled={pending !== null}
            onClick={() => run(thread.paused ? "resume" : "pause")}
          >
            {thread.paused ? <PlayIcon /> : <PauseIcon />}
            {thread.paused ? "Reanudar asistente" : "Pausar asistente"}
          </DropdownMenuItem>
          <DropdownMenuSeparator className="lg:hidden" />
          <DropdownMenuItem
            variant="destructive"
            onClick={() => setConfirming(true)}
          >
            <Trash2Icon />
            Eliminar conversación
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar esta conversación?</AlertDialogTitle>
            <AlertDialogDescription>
              Se eliminará la conversación y todos sus mensajes en LeadScope. El
              contacto en HubSpot no se modifica.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(thread.id, {
                  onSuccess: () => {
                    toast.success("Conversación eliminada.");
                    router.replace(returnHref);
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
