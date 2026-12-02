-- Which device class opened the checkout draft (MOBILE/TABLET/DESKTOP),
-- captured from the User-Agent at save time so the admin lists can show it
-- without joining the analytics stream.
ALTER TABLE "checkout_drafts" ADD COLUMN "device_type" VARCHAR(16);
