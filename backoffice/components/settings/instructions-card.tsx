"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { FlaskConicalIcon } from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import {
  MarkdownEditorSurface,
  useMarkdownEditorMode,
} from "@/components/markdown/markdown-editor";
import { Section } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ApiError } from "@/lib/api";
import { testChatOwner } from "@/lib/assistant-test-storage";
import { useAuth } from "@/lib/auth";
import { formatNumber } from "@/lib/format";
import { useMe, useSaveInstructions } from "@/lib/queries";
import {
  clearSettingsTestDraftKeys,
  loadSettingsTestDraft,
  saveSettingsTestDraft,
} from "@/lib/settings-draft-storage";

const PLACEHOLDER =
  "## Sobre la empresa\nQué ofrecemos, cómo presentarnos y qué evitar…";

export function InstructionsCard({
  instructions,
  maxChars,
}: {
  instructions: string;
  maxChars: number;
}) {
  const router = useRouter();
  const { email } = useAuth();
  const me = useMe();
  const companyId = me.data?.company?.id ?? null;
  const owner = email && companyId ? testChatOwner(email, companyId) : null;
  const [hydratedOwner, setHydratedOwner] = useState<string | null>(owner);
  const [draft, setDraft] = useState(() => {
    const saved = owner ? loadSettingsTestDraft(owner) : null;
    return saved?.instructions !== undefined
      ? saved.instructions
      : instructions;
  });
  const [error, setError] = useState<string | null>(null);
  const save = useSaveInstructions();

  if (owner && owner !== hydratedOwner) {
    setHydratedOwner(owner);
    if (draft.trim() === instructions) {
      const saved = loadSettingsTestDraft(owner);
      if (saved?.instructions !== undefined) setDraft(saved.instructions);
    }
  }

  // Server and hydration both start in visual mode. The browser's last choice is read on the
  // client afterwards, same as the dev sign-in token.
  const [mode, changeMode] = useMarkdownEditorMode();
  const dirty = draft.trim() !== instructions;
  const length = draft.trim().length;
  const over = length > maxChars;

  // A save re-keys this card with the new version, so the outcome is read from the promise.
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    save.mutateAsync(draft).then(
      (result) => {
        if (owner) clearSettingsTestDraftKeys(owner, ["instructions"]);
        toast.success(
          result.changed
            ? "Instrucciones guardadas."
            : "No hay cambios para guardar.",
        );
      },
      (cause: Error) => {
        setError(
          cause instanceof ApiError
            ? (cause.fields?.instructions ?? cause.message)
            : cause.message,
        );
      },
    );
  };

  return (
    <Section
      title="Instrucciones"
      description="Contexto sobre tu empresa y pautas para el asistente. Sube catálogos y documentos en Conocimiento."
    >
      <form
        onSubmit={onSubmit}
        className={cn(
          "overflow-hidden rounded-xl bg-card ring-1 ring-border/60 transition-shadow focus-within:ring-2 focus-within:ring-ring/50 dark:ring-0",
          error &&
            "ring-2 ring-destructive focus-within:ring-destructive/60 dark:ring-2",
        )}
      >
        <MarkdownEditorSurface
          id="company-instructions"
          value={draft}
          onChange={(next) => {
            setDraft(next);
            setError(null);
          }}
          mode={mode}
          onModeChange={changeMode}
          maxLength={maxChars + 200}
          ariaInvalid={Boolean(error)}
          ariaLabel="Instrucciones de la empresa"
          modeTabsAriaLabel="Modo de las instrucciones"
          toolbarAriaLabel="Formato de instrucciones"
          visualPlaceholder="Escribe las instrucciones del asistente o usa / para dar formato…"
          markdownPlaceholder={PLACEHOLDER}
        />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border/70 px-4 py-2.5 sm:px-5">
          <p
            role={error ? "alert" : undefined}
            className={cn(
              "min-w-0 flex-1 text-[13px]",
              error ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {error ??
              (mode === "visual"
                ? "Escribe / para insertar títulos o listas. Se aplican después de las reglas de la plataforma."
                : "Se aplican después de las reglas de la plataforma.")}
          </p>
          <span
            className={cn(
              "text-xs tabular-nums",
              over ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {formatNumber(length)} / {formatNumber(maxChars)}
          </span>
          <div className="flex w-full flex-wrap justify-end gap-2 sm:w-auto">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="max-sm:grow"
              disabled={!dirty || save.isPending}
              onClick={() => {
                setDraft(instructions);
                setError(null);
                if (owner) clearSettingsTestDraftKeys(owner, ["instructions"]);
              }}
            >
              Descartar
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="max-sm:grow"
              disabled={!dirty || save.isPending}
              onClick={() => {
                if (owner) {
                  saveSettingsTestDraft(owner, { instructions: draft });
                }
                router.push("/probar");
              }}
            >
              <FlaskConicalIcon />
              Probar borrador
            </Button>
            <Button
              type="submit"
              size="sm"
              className="max-sm:grow"
              disabled={!dirty || save.isPending}
            >
              {save.isPending ? <Spinner /> : null}
              Guardar
            </Button>
          </div>
        </div>
      </form>
    </Section>
  );
}
