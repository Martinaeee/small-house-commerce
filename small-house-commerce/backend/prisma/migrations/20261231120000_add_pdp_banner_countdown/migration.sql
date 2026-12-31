-- Independent per-product switch for the PDP promo banner's daily countdown.
ALTER TABLE "products"
ADD COLUMN "pdp_banner_countdown_enabled" BOOLEAN NOT NULL DEFAULT false;
