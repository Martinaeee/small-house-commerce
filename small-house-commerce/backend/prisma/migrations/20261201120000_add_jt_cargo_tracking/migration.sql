-- J&T Cargo tracking (design 2026-11-30). Purely additive:
--   * LogisticsEventStatus gains UNKNOWN as its first value (information-only
--     scans are never a business-state trigger).
--   * Two new enums record provenance explicitly instead of inferring a
--     tracker from free-text carrier labels.
--   * Shipment gains polling-schedule columns and one composite index.
--   * LogisticsEvent gains a source default (QIANYI keeps historical rows
--     valid) plus nullable raw-scan detail.
-- No rename, no backfill, no drop, no uniqueness on tracking_number.

-- AlterEnum: UNKNOWN is first so enum order matches the Prisma schema.
-- Only the value is added here; no row uses it in this transaction.
ALTER TYPE "LogisticsEventStatus" ADD VALUE 'UNKNOWN' BEFORE 'SHIPPED';

-- CreateEnum
CREATE TYPE "CarrierTrackingProvider" AS ENUM ('JT_CARGO');

-- CreateEnum
CREATE TYPE "LogisticsEventSource" AS ENUM ('QIANYI', 'JT_CARGO', 'ADMIN');

-- AlterTable
ALTER TABLE "shipments" ADD COLUMN     "tracking_provider" "CarrierTrackingProvider",
ADD COLUMN     "tracking_checked_at" TIMESTAMPTZ(3),
ADD COLUMN     "tracking_next_check_at" TIMESTAMPTZ(3),
ADD COLUMN     "tracking_failures" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "tracking_error" TEXT;

-- AlterTable
ALTER TABLE "logistics_events" ADD COLUMN     "source" "LogisticsEventSource" NOT NULL DEFAULT 'QIANYI',
ADD COLUMN     "description" TEXT,
ADD COLUMN     "scan_code" TEXT,
ADD COLUMN     "scan_type" TEXT,
ADD COLUMN     "area" TEXT,
ADD COLUMN     "network_name" TEXT,
ADD COLUMN     "next_stop_name" TEXT,
ADD COLUMN     "problem_type" TEXT,
ADD COLUMN     "staff_name" TEXT,
ADD COLUMN     "staff_contact" TEXT,
ADD COLUMN     "photo_urls" JSONB,
ADD COLUMN     "raw_payload" JSONB;

-- CreateIndex
CREATE INDEX "shipments_tracking_provider_tracking_next_check_at_idx" ON "shipments"("tracking_provider", "tracking_next_check_at");
