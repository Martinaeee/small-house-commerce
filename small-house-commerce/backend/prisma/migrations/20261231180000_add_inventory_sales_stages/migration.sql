-- Sales authority decoupled from physical stock: SKU lifecycle stage, incoming
-- stock plans, and pre-order quota reservations.

CREATE TYPE "SalesStage" AS ENUM ('TRIAL', 'PROCURING', 'ON_SALE', 'RESTOCKING');
CREATE TYPE "StockPlanKind" AS ENUM ('PURCHASE', 'REPLENISHMENT');
CREATE TYPE "StockPlanStatus" AS ENUM ('CONFIRMED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED');
CREATE TYPE "QuotaReservationStatus" AS ENUM ('ACTIVE', 'FULFILLED', 'RELEASED');

ALTER TABLE "skus"
  ADD COLUMN "sales_stage" "SalesStage" NOT NULL DEFAULT 'ON_SALE',
  ADD COLUMN "trial_order_limit" INTEGER,
  ADD COLUMN "expected_arrival_date" DATE;

CREATE TABLE "stock_plans" (
  "id" UUID NOT NULL,
  "sku_id" UUID NOT NULL,
  "kind" "StockPlanKind" NOT NULL,
  "quantity" INTEGER NOT NULL,
  "received_quantity" INTEGER NOT NULL DEFAULT 0,
  "expected_arrival_date" DATE,
  "status" "StockPlanStatus" NOT NULL DEFAULT 'CONFIRMED',
  "note" VARCHAR(255),
  "qianyi_purchase_order_no" VARCHAR(100),
  "created_by" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "stock_plans_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "sku_quota_reservations" (
  "id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "sku_id" UUID NOT NULL,
  "warehouse_id" UUID NOT NULL,
  "quantity" INTEGER NOT NULL,
  "fulfilled_quantity" INTEGER NOT NULL DEFAULT 0,
  "status" "QuotaReservationStatus" NOT NULL DEFAULT 'ACTIVE',
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "sku_quota_reservations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "stock_plans_sku_id_status_idx" ON "stock_plans"("sku_id", "status");
CREATE INDEX "stock_plans_expected_arrival_date_idx" ON "stock_plans"("expected_arrival_date");
CREATE INDEX "sku_quota_reservations_order_id_idx" ON "sku_quota_reservations"("order_id");
CREATE INDEX "sku_quota_reservations_sku_id_status_idx" ON "sku_quota_reservations"("sku_id", "status");

ALTER TABLE "stock_plans"
  ADD CONSTRAINT "stock_plans_sku_id_fkey"
  FOREIGN KEY ("sku_id") REFERENCES "skus"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "sku_quota_reservations"
  ADD CONSTRAINT "sku_quota_reservations_order_id_fkey"
  FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "sku_quota_reservations"
  ADD CONSTRAINT "sku_quota_reservations_sku_id_fkey"
  FOREIGN KEY ("sku_id") REFERENCES "skus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "sku_quota_reservations"
  ADD CONSTRAINT "sku_quota_reservations_warehouse_id_fkey"
  FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
