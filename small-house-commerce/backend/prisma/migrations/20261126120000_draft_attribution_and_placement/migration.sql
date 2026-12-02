-- Attribution parity between checkout drafts and orders.
-- Drafts freeze the shopper's marketing signals at checkout time so an
-- operator conversion can replay them instead of recording the order as
-- organic; orders gain an explicit placement column next to the adid.

ALTER TABLE "checkout_drafts" ADD COLUMN "attribution" JSONB;

ALTER TABLE "order_attributions" ADD COLUMN "placement" VARCHAR(20);

-- Backfill what the recorded utm_source already tells us.
UPDATE "order_attributions"
SET "placement" = CASE
    WHEN lower("utm_source") IN ('fb', 'facebook', 'facebook.com') THEN 'FACEBOOK'
    WHEN lower("utm_source") IN ('ig', 'instagram', 'instagram.com') THEN 'INSTAGRAM'
    WHEN lower("utm_source") IN ('messenger', 'msgr') THEN 'MESSENGER'
    WHEN lower("utm_source") IN ('an', 'audience_network') THEN 'AUDIENCE_NETWORK'
    ELSE NULL
  END
WHERE lower("utm_source") IN
  ('fb', 'facebook', 'facebook.com', 'ig', 'instagram', 'instagram.com',
   'messenger', 'msgr', 'an', 'audience_network');
