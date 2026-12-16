-- Enable Row Level Security with no policies (default deny for Supabase PostgREST
-- `anon` and `authenticated` roles). The backend accesses Postgres directly through
-- Prisma as the table owner / BYPASSRLS role and never exposes tables via Data API.

ALTER TABLE "AdminAuditEntry" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Company" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CompanySettingsVersion" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "KnowledgeFile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "KnowledgeFolder" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LeadStageChange" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LlmUsage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Message" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Operator" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PushSubscription" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Thread" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ThreadNote" ENABLE ROW LEVEL SECURITY;

-- Guarded so Prisma's shadow database (which omits `_prisma_migrations`) replays cleanly.
DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public."_prisma_migrations" ENABLE ROW LEVEL SECURITY';
  END IF;
END $$;
