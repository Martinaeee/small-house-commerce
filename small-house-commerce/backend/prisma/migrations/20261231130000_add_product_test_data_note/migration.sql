-- Internal test/ad lifecycle tag and free-form operator note on products.
CREATE TYPE "TestDataTag" AS ENUM ('TESTING', 'STABLE_SALES', 'PAUSED_ADS', 'ELIMINATED');

ALTER TABLE "products"
ADD COLUMN "test_data_tag" "TestDataTag",
ADD COLUMN "test_data_note" VARCHAR(500);
