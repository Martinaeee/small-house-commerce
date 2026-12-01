-- J&T Cargo cost quoting (design 2026-11-30). Purely additive:
--   * Five enums record profile/mapping state and the explicit reason an
--     estimate could not be produced.
--   * jt_warehouse_profiles holds per-warehouse request parameters and a
--     non-sensitive credential key (secrets stay in server config).
--   * jt_address_mappings holds explicit PSGC-to-J&T area mappings.
--   * shipping_cost_estimates is an append-only snapshot + async job row;
--     rows carry routing/package inputs only, never recipient PII.
-- No seeded account values, contract rates, or addresses: operations
-- configure those through protected admin/config paths after deploy.
-- No drop, no alter of existing columns, no backfill.

-- CreateEnum
CREATE TYPE "JtWarehouseProfileStatus" AS ENUM ('ACTIVE', 'UNCONFIGURED', 'DISABLED');

-- CreateEnum
CREATE TYPE "JtAddressMappingStatus" AS ENUM ('AUTO_VERIFIED', 'MANUAL_VERIFIED', 'DISABLED');

-- CreateEnum
CREATE TYPE "ShippingCostEstimatePhase" AS ENUM ('INITIAL', 'FULFILLMENT', 'MANUAL_RECHECK');

-- CreateEnum
CREATE TYPE "ShippingCostEstimateStatus" AS ENUM ('PENDING', 'SUCCESS', 'PROFILE_UNCONFIGURED', 'ADDRESS_UNMAPPED', 'MISSING_PACKAGE_DATA', 'RATE_UNAVAILABLE', 'AMOUNT_MISMATCH', 'API_ERROR');

-- CreateEnum
CREATE TYPE "InsuranceKnowledge" AS ENUM ('UNKNOWN', 'NOT_INSURED', 'INSURED');

-- CreateTable
CREATE TABLE "jt_warehouse_profiles" (
    "id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "status" "JtWarehouseProfileStatus" NOT NULL,
    "credential_key" TEXT,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'PHP',
    "payment_type" INTEGER,
    "express_type" TEXT,
    "delivery_type" TEXT,
    "goods_type" TEXT,
    "send_province" TEXT,
    "send_city" TEXT,
    "send_area" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "jt_warehouse_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jt_address_mappings" (
    "id" UUID NOT NULL,
    "psgc_key" VARCHAR(64) NOT NULL,
    "psgc_province" TEXT NOT NULL,
    "psgc_city" TEXT NOT NULL,
    "psgc_barangay" TEXT,
    "jt_province" TEXT NOT NULL,
    "jt_city" TEXT NOT NULL,
    "jt_area" TEXT NOT NULL,
    "status" "JtAddressMappingStatus" NOT NULL,
    "verified_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "jt_address_mappings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipping_cost_estimates" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "shipment_id" UUID,
    "warehouse_profile_id" UUID,
    "phase" "ShippingCostEstimatePhase" NOT NULL,
    "status" "ShippingCostEstimateStatus" NOT NULL DEFAULT 'PENDING',
    "dedupe_key" VARCHAR(64) NOT NULL,
    "input_hash" VARCHAR(64) NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'PHP',
    "total_quantity" INTEGER,
    "actual_weight_kg" DECIMAL(12,3),
    "volumetric_weight_kg" DECIMAL(12,3),
    "submitted_weight_kg" DECIMAL(12,3),
    "pricing_weight_kg" DECIMAL(12,3),
    "estimate_sum_freight" DECIMAL(12,2),
    "base_freight_pre_vat" DECIMAL(12,2),
    "freight_vat" DECIMAL(12,2),
    "cod_collectible" DECIMAL(12,2),
    "cod_fee_pre_vat" DECIMAL(12,2),
    "cod_fee_vat" DECIMAL(12,2),
    "insurance_knowledge" "InsuranceKnowledge" NOT NULL DEFAULT 'UNKNOWN',
    "insurance_fee" DECIMAL(12,2),
    "estimated_total" DECIMAL(12,2),
    "jt_code" TEXT,
    "jt_message" TEXT,
    "origin_snapshot" JSONB NOT NULL,
    "destination_snapshot" JSONB NOT NULL,
    "package_snapshot" JSONB NOT NULL,
    "response_snapshot" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "shipping_cost_estimates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "jt_warehouse_profiles_warehouse_id_key" ON "jt_warehouse_profiles"("warehouse_id");

-- CreateIndex
CREATE UNIQUE INDEX "jt_address_mappings_psgc_key_key" ON "jt_address_mappings"("psgc_key");

-- CreateIndex
CREATE INDEX "jt_address_mappings_psgc_province_psgc_city_idx" ON "jt_address_mappings"("psgc_province", "psgc_city");

-- CreateIndex
CREATE UNIQUE INDEX "shipping_cost_estimates_dedupe_key_key" ON "shipping_cost_estimates"("dedupe_key");

-- CreateIndex
CREATE INDEX "shipping_cost_estimates_order_id_phase_idx" ON "shipping_cost_estimates"("order_id", "phase");

-- CreateIndex
CREATE INDEX "shipping_cost_estimates_order_id_created_at_idx" ON "shipping_cost_estimates"("order_id", "created_at");

-- CreateIndex
CREATE INDEX "shipping_cost_estimates_shipment_id_created_at_idx" ON "shipping_cost_estimates"("shipment_id", "created_at");

-- CreateIndex
CREATE INDEX "shipping_cost_estimates_status_next_attempt_at_idx" ON "shipping_cost_estimates"("status", "next_attempt_at");

-- AddForeignKey
ALTER TABLE "jt_warehouse_profiles" ADD CONSTRAINT "jt_warehouse_profiles_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipping_cost_estimates" ADD CONSTRAINT "shipping_cost_estimates_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipping_cost_estimates" ADD CONSTRAINT "shipping_cost_estimates_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipping_cost_estimates" ADD CONSTRAINT "shipping_cost_estimates_warehouse_profile_id_fkey" FOREIGN KEY ("warehouse_profile_id") REFERENCES "jt_warehouse_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
