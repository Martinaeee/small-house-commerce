-- Ordered global product pool for mobile PDP quick recommendations.
ALTER TABLE "site_settings"
ADD COLUMN "quick_recommendation_product_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
