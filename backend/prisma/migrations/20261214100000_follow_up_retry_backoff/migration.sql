-- AlterTable
ALTER TABLE "Thread" ADD COLUMN "followUpAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "followUpNextAttemptAt" TIMESTAMP(3);
