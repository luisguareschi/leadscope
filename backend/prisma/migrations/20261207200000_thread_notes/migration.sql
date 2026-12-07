-- Operators write internal notes on a thread. Notes live apart from "Message" so they never reach
-- the lead, the model's history, follow-ups, metrics, or HubSpot.

CREATE TABLE "ThreadNote" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "authorId" TEXT,
    "authorEmail" TEXT NOT NULL,
    "authorSupport" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ThreadNote_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ThreadNote_threadId_createdAt_idx" ON "ThreadNote"("threadId", "createdAt");
CREATE INDEX "ThreadNote_companyId_idx" ON "ThreadNote"("companyId");
CREATE INDEX "ThreadNote_authorId_idx" ON "ThreadNote"("authorId");

ALTER TABLE "ThreadNote" ADD CONSTRAINT "ThreadNote_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ThreadNote" ADD CONSTRAINT "ThreadNote_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "Thread"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ThreadNote" ADD CONSTRAINT "ThreadNote_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "Operator"("id") ON DELETE SET NULL ON UPDATE CASCADE;
