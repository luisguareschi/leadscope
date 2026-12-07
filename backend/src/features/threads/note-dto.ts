import type { Prisma } from "../../generated/prisma/client.js";

export const noteSelect = {
  id: true,
  body: true,
  authorEmail: true,
  authorSupport: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ThreadNoteSelect;

type NoteRow = Prisma.ThreadNoteGetPayload<{ select: typeof noteSelect }>;

export type ThreadNoteDto = {
  id: string;
  body: string;
  author: { email: string; support: boolean };
  createdAt: Date;
  updatedAt: Date;
};

export function toThreadNoteDto(note: NoteRow): ThreadNoteDto {
  return {
    id: note.id,
    body: note.body,
    author: { email: note.authorEmail, support: note.authorSupport },
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
  };
}
