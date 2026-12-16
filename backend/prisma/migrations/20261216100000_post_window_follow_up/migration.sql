-- AlterTable
ALTER TABLE "Thread" ADD COLUMN "postWindowFollowUpCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "lastPostWindowFollowUpAt" TIMESTAMP(3),
ADD COLUMN "postWindowFollowUpAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "postWindowFollowUpNextAttemptAt" TIMESTAMP(3);
