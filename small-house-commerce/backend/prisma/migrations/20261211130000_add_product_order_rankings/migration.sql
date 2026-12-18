-- Best Sellers becomes an automatic, daily-refreshed order-count ranking.
-- The initial snapshot is seeded here so the storefront never sees an empty
-- collection immediately after the deploy; the scheduler replaces it daily.
CREATE TABLE "product_order_rankings" (
  "product_id" UUID NOT NULL,
  "order_count" INTEGER NOT NULL,
  "rank" INTEGER NOT NULL,
  "window_start" TIMESTAMPTZ(3) NOT NULL,
  "window_end" TIMESTAMPTZ(3) NOT NULL,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "product_order_rankings_pkey" PRIMARY KEY ("product_id")
);

CREATE UNIQUE INDEX "product_order_rankings_rank_key"
  ON "product_order_rankings"("rank");

ALTER TABLE "product_order_rankings"
  ADD CONSTRAINT "product_order_rankings_product_id_fkey"
  FOREIGN KEY ("product_id") REFERENCES "products"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- Distinct orders per product in the last 90 days. Every order status counts
-- (this is order heat), but obvious test rows by order number, customer name
-- or customer note are ignored.
INSERT INTO "product_order_rankings" (
  "product_id",
  "order_count",
  "rank",
  "window_start",
  "window_end",
  "updated_at"
)
SELECT
  ranked.product_id,
  ranked.order_count,
  ranked.rank,
  now() - interval '90 days',
  now(),
  now()
FROM (
  SELECT
    oi.product_id,
    COUNT(DISTINCT o.id)::int AS order_count,
    ROW_NUMBER() OVER (
      ORDER BY COUNT(DISTINCT o.id) DESC, p.created_at DESC, p.id ASC
    )::int AS rank
  FROM "orders" o
  JOIN "order_items" oi ON oi.order_id = o.id
  JOIN "products" p ON p.id = oi.product_id
  JOIN "customers" c ON c.id = o.customer_id
  WHERE o.created_at >= now() - interval '90 days'
    AND oi.product_id IS NOT NULL
    AND p.status = 'ACTIVE'
    AND o.order_number NOT ILIKE '%TEST%'
    AND COALESCE(o.customer_note, '') !~* '(^|[^a-z])test([^a-z]|$)'
    AND COALESCE(c.name, '') !~* '(^|[^a-z])test([^a-z]|$)'
  GROUP BY oi.product_id, p.created_at, p.id
) ranked
WHERE ranked.rank <= 8;
