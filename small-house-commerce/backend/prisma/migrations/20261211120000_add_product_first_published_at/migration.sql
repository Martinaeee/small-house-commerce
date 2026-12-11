-- New Arrivals needs a "first time this product went live" timestamp.
-- There is no product status-history table in this database, so the backfill
-- uses createdAt only for products that are ACTIVE today. Old products are
-- therefore ordered by their original creation time instead of being stamped
-- with the deployment date, which would flood New Arrivals with every product.
ALTER TABLE "products"
  ADD COLUMN "first_published_at" TIMESTAMPTZ(3);

UPDATE "products"
SET "first_published_at" = "created_at"
WHERE "status" = 'ACTIVE'
  AND "first_published_at" IS NULL;

CREATE INDEX "products_status_first_published_at_idx"
  ON "products"("status", "first_published_at");

-- Category is now the single manual product classification and must point at
-- a leaf. These production products still sit on a root category; move each
-- one to the closest existing leaf under the same root (except the underbed
-- bin, which belongs to Bedroom Storage).
WITH moves(product_code, parent_slug, leaf_slug) AS (
  VALUES
    ('P-000010', 'storage-organization', 'cabinets-drawers'),
    ('P-000038', 'storage-organization', 'cabinets-drawers'),
    ('P-000009', 'storage-organization', 'cabinets-drawers'),
    ('P-000042', 'storage-organization', 'wardrobes'),
    ('P-000025', 'storage-organization', 'bedroom-storage'),
    ('P-000008', 'storage-organization', 'cabinets-drawers'),
    ('P-000035', 'storage-organization', 'kitchen-bathroom-storage'),
    ('P-000019', 'tables-desks', 'desks'),
    ('P-000022', 'tables-desks', 'desks'),
    ('P-000040', 'chairs-stools', 'office-chairs'),
    ('P-000039', 'chairs-stools', 'office-chairs')
)
UPDATE "products" AS p
SET "category_id" = leaf."id"
FROM moves
JOIN "categories" AS leaf ON leaf."slug" = moves."leaf_slug"
JOIN "categories" AS parent ON parent."slug" = moves."parent_slug"
WHERE p."product_code" = moves."product_code"
  AND p."category_id" = parent."id";
