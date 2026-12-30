-- Online orders now reserve stock only once the gateway verifies the
-- payment, so a failed payment owns no stock. Online orders created before
-- that rule reserved at checkout and their reservation stayed ACTIVE after
-- the attempt ended FAILED. Release those reservations and give the units
-- back to available.
--
-- Only ACTIVE reservations of SUNRATE orders whose payment status is FAILED
-- are touched (one order in production: PH100097). COD reservations —
-- confirmed or still unconfirmed — are untouched: COD keeps reserving at
-- order creation. Idempotent: once released, the rows are no longer ACTIVE.

WITH stale AS (
  SELECT
    r."id",
    r."order_id",
    r."sku_id",
    r."warehouse_id",
    r."quantity"
  FROM "inventory_reservations" r
  JOIN "orders" o ON o."id" = r."order_id"
  WHERE r."status" = 'ACTIVE'
    AND o."payment_status" = 'FAILED'
    AND EXISTS (
      SELECT 1
      FROM "payments" p
      WHERE p."order_id" = o."id"
        AND p."method" = 'SUNRATE'
    )
),
totals AS (
  SELECT
    "sku_id",
    "warehouse_id",
    SUM("quantity")::int AS "quantity"
  FROM stale
  GROUP BY "sku_id", "warehouse_id"
),
released_inventory AS (
  UPDATE "inventory" i
     SET "reserved" = GREATEST(i."reserved" - t."quantity", 0),
         "updated_at" = now()
    FROM totals t
   WHERE i."sku_id" = t."sku_id"
     AND i."warehouse_id" = t."warehouse_id"
  RETURNING i."id"
),
released_reservations AS (
  UPDATE "inventory_reservations" r
     SET "status" = 'RELEASED'
    FROM stale s
   WHERE r."id" = s."id"
  RETURNING r."id", r."order_id", r."sku_id", r."warehouse_id", r."quantity"
)
INSERT INTO "inventory_movements" (
  "id",
  "sku_id",
  "warehouse_id",
  "movement_type",
  "quantity",
  "reference_type",
  "reference_id",
  "created_at"
)
SELECT
  gen_random_uuid(),
  rr."sku_id",
  rr."warehouse_id",
  'RESERVATION_RELEASED'::"MovementType",
  rr."quantity",
  'ORDER',
  rr."order_id",
  now()
FROM released_reservations rr;
