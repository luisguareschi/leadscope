-- CreateEnum
CREATE TYPE "PlatformCostCategory" AS ENUM ('infrastructure', 'ai', 'messaging', 'domain', 'software', 'other');

-- CreateEnum
CREATE TYPE "PlatformCostFrequency" AS ENUM ('monthly', 'yearly', 'one_time');

-- CreateEnum
CREATE TYPE "ClientBillingStatus" AS ENUM ('active', 'trial', 'paused', 'cancelled');

-- CreateEnum
CREATE TYPE "ClientChargeKind" AS ENUM ('subscription', 'anthropic_reimbursement', 'one_time');

-- CreateEnum
CREATE TYPE "ClientChargeStatus" AS ENUM ('pending', 'paid', 'waived');

-- CreateTable
CREATE TABLE "PlatformCost" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" "PlatformCostCategory" NOT NULL DEFAULT 'infrastructure',
    "frequency" "PlatformCostFrequency" NOT NULL DEFAULT 'monthly',
    "amountCents" INTEGER NOT NULL,
    "startMonth" TEXT NOT NULL,
    "endMonth" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformCost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyBillingProfile" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "monthlyFeeCents" INTEGER NOT NULL DEFAULT 0,
    "billingDay" INTEGER NOT NULL DEFAULT 1,
    "billingStartMonth" TEXT,
    "status" "ClientBillingStatus" NOT NULL DEFAULT 'active',
    "anthropicPaidByPlatform" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyBillingProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientCharge" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "kind" "ClientChargeKind" NOT NULL DEFAULT 'subscription',
    "description" TEXT NOT NULL DEFAULT 'Abono mensual',
    "amountCents" INTEGER NOT NULL,
    "status" "ClientChargeStatus" NOT NULL DEFAULT 'pending',
    "dueDate" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "paymentMethod" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientCharge_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PlatformCost_startMonth_endMonth_idx" ON "PlatformCost"("startMonth", "endMonth");

-- CreateIndex
CREATE UNIQUE INDEX "CompanyBillingProfile_companyId_key" ON "CompanyBillingProfile"("companyId");

-- CreateIndex
CREATE INDEX "ClientCharge_month_status_idx" ON "ClientCharge"("month", "status");

-- CreateIndex
CREATE INDEX "ClientCharge_companyId_month_idx" ON "ClientCharge"("companyId", "month");

-- CreateIndex
CREATE UNIQUE INDEX "ClientCharge_companyId_month_subscription_key" ON "ClientCharge"("companyId", "month") WHERE ("kind" = 'subscription');

-- CreateIndex
CREATE UNIQUE INDEX "ClientCharge_companyId_month_anthropic_key" ON "ClientCharge"("companyId", "month") WHERE ("kind" = 'anthropic_reimbursement');

-- AddForeignKey
ALTER TABLE "CompanyBillingProfile" ADD CONSTRAINT "CompanyBillingProfile_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientCharge" ADD CONSTRAINT "ClientCharge_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Default-deny Row Level Security for Supabase PostgREST.
ALTER TABLE "PlatformCost" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CompanyBillingProfile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ClientCharge" ENABLE ROW LEVEL SECURITY;
