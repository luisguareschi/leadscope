import { z } from "zod";

export const MAX_NOTE_CHARS = 4000;

export const noteParamsSchema = z.object({
  id: z.string().min(1).max(64),
  noteId: z.string().min(1).max(64),
});

export const noteBodySchema = z.strictObject({
  body: z
    .string()
    .trim()
    .min(1, "Escribe la nota.")
    .max(MAX_NOTE_CHARS, `Una nota tiene hasta ${MAX_NOTE_CHARS} caracteres.`),
});
