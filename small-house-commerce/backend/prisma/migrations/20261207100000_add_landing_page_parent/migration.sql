ALTER TABLE "product_landing_pages"
  ADD COLUMN "parent_id" UUID;

CREATE INDEX "product_landing_pages_parent_id_idx"
  ON "product_landing_pages"("parent_id");

ALTER TABLE "product_landing_pages"
  ADD CONSTRAINT "product_landing_pages_parent_id_fkey"
  FOREIGN KEY ("parent_id") REFERENCES "product_landing_pages"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
