-- LUWAG-created J&T Express waybills: sender details on the warehouse
-- profile and carrier order/sorting identifiers on the shipment. Additive.
ALTER TABLE "jt_warehouse_profiles"
  ADD COLUMN "sender_name" TEXT,
  ADD COLUMN "sender_phone" TEXT,
  ADD COLUMN "sender_address" TEXT,
  ADD COLUMN "sender_postal_code" VARCHAR(20);

ALTER TABLE "shipments"
  ADD COLUMN "carrier_order_number" VARCHAR(64),
  ADD COLUMN "sorting_code" VARCHAR(40),
  ADD COLUMN "sorting_no" VARCHAR(40);

CREATE UNIQUE INDEX "shipments_carrier_order_number_key"
  ON "shipments"("carrier_order_number");
