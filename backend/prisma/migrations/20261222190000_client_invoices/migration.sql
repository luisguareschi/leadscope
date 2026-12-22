-- CreateEnum
CREATE TYPE "ClientInvoiceStatus" AS ENUM ('issued', 'voided');

-- CreateTable
CREATE TABLE "PlatformBillingSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "issuerName" TEXT NOT NULL DEFAULT 'LeadScope',
    "issuerEmail" TEXT,
    "issuerPhone" TEXT,
    "issuerAddress" TEXT,
    "paymentDetails" TEXT,
    "footerNotes" TEXT,
    "invoicePrefix" TEXT NOT NULL DEFAULT 'FAC',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformBillingSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientInvoice" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "sequenceYear" INTEGER NOT NULL,
    "sequenceNumber" INTEGER NOT NULL,
    "status" "ClientInvoiceStatus" NOT NULL DEFAULT 'issued',
    "issueDate" TIMESTAMP(3) NOT NULL,
    "dueDate" TIMESTAMP(3),
    "recipientName" TEXT NOT NULL,
    "issuerName" TEXT NOT NULL,
    "issuerEmail" TEXT,
    "issuerPhone" TEXT,
    "issuerAddress" TEXT,
    "paymentDetails" TEXT,
    "footerNotes" TEXT,
    "notes" TEXT,
    "totalCents" INTEGER NOT NULL,
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT,
    "createdByEmail" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientInvoiceItem" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "chargeId" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "description" TEXT NOT NULL,
    "periodMonth" TEXT,
    "amountCents" INTEGER NOT NULL,

    CONSTRAINT "ClientInvoiceItem_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "ClientCharge" ADD COLUMN "invoiceId" TEXT;

-- CreateIndex
CREATE INDEX "ClientCharge_invoiceId_idx" ON "ClientCharge"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "ClientInvoice_number_key" ON "ClientInvoice"("number");

-- CreateIndex
CREATE UNIQUE INDEX "ClientInvoice_sequenceYear_sequenceNumber_key" ON "ClientInvoice"("sequenceYear", "sequenceNumber");

-- CreateIndex
CREATE INDEX "ClientInvoice_companyId_createdAt_idx" ON "ClientInvoice"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX "ClientInvoice_status_issueDate_idx" ON "ClientInvoice"("status", "issueDate");

-- CreateIndex
CREATE INDEX "ClientInvoiceItem_invoiceId_sortOrder_idx" ON "ClientInvoiceItem"("invoiceId", "sortOrder");

-- AddForeignKey
ALTER TABLE "ClientCharge" ADD CONSTRAINT "ClientCharge_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "ClientInvoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientInvoice" ADD CONSTRAINT "ClientInvoice_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientInvoiceItem" ADD CONSTRAINT "ClientInvoiceItem_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "ClientInvoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Default-deny Row Level Security for Supabase PostgREST.
ALTER TABLE "PlatformBillingSettings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ClientInvoice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ClientInvoiceItem" ENABLE ROW LEVEL SECURITY;
