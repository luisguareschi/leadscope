"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import type { KnowledgeFile } from "@/lib/types";

/** Same limit as the API (`description: z.string().max(300)`). */
export const DESCRIPTION_MAX_LENGTH = 300;

/** Adds, edits, or clears the note the assistant reads about a file. Empty saves `null`. */
export function DescriptionDialog({
  file,
  onSubmit,
  onClose,
}: {
  file: KnowledgeFile | null;
  onSubmit: (
    file: KnowledgeFile,
    description: string | null,
  ) => Promise<unknown>;
  onClose: () => void;
}) {
  return (
    <Dialog open={file !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        {file ? (
          <DescriptionForm
            key={file.id}
            file={file}
            onSubmit={onSubmit}
            onClose={onClose}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function DescriptionForm({
  file,
  onSubmit,
  onClose,
}: {
  file: KnowledgeFile;
  onSubmit: (
    file: KnowledgeFile,
    description: string | null,
  ) => Promise<unknown>;
  onClose: () => void;
}) {
  const [value, setValue] = useState(file.description ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const trimmed = value.trim();
  const unchanged = trimmed === (file.description ?? "").trim();
  const isPublic = file.visibility === "public";

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={async (event) => {
        event.preventDefault();
        if (unchanged || saving) return;
        setSaving(true);
        setError(null);
        try {
          await onSubmit(file, trimmed || null);
          onClose();
        } catch (failure) {
          setError(
            failure instanceof Error ? failure.message : "No se pudo guardar.",
          );
        } finally {
          setSaving(false);
        }
      }}
    >
      <DialogHeader>
        <DialogTitle>Editar descripción</DialogTitle>
        <DialogDescription className="break-words">
          {file.name}
        </DialogDescription>
      </DialogHeader>
      <Field data-invalid={error ? true : undefined}>
        <FieldLabel htmlFor="knowledge-description">Descripción</FieldLabel>
        <Textarea
          id="knowledge-description"
          autoFocus
          className="min-h-24"
          maxLength={DESCRIPTION_MAX_LENGTH}
          value={value}
          placeholder={
            isPublic
              ? "Ej.: Brochure comercial con fotos para enviar cuando pidan detalles."
              : "Ej.: Lista oficial de precios y disponibilidad; manda sobre el brochure."
          }
          aria-invalid={error ? true : undefined}
          onChange={(event) => {
            setValue(event.target.value);
            setError(null);
          }}
        />
        <div className="flex items-start justify-between gap-3">
          <FieldDescription>
            El asistente lee esta nota para entender qué contiene el archivo y
            cuándo usarlo. Déjala vacía para quitarla.
          </FieldDescription>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {value.length}/{DESCRIPTION_MAX_LENGTH}
          </span>
        </div>
        {error ? <FieldError>{error}</FieldError> : null}
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" disabled={unchanged || saving}>
          {saving ? <Spinner /> : null}
          Guardar
        </Button>
      </DialogFooter>
    </form>
  );
}
