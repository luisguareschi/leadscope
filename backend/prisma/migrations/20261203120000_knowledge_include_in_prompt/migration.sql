-- AlterTable
ALTER TABLE "KnowledgeFile" ADD COLUMN "includeInPrompt" BOOLEAN NOT NULL DEFAULT true;

-- Media-only images never contain prompt text.
UPDATE "KnowledgeFile" SET "includeInPrompt" = false WHERE "format" IN ('jpg', 'png', 'webp');
