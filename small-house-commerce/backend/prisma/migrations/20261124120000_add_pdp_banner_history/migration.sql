-- Re-usable PDP promo banners: every save that carries banner copy records
-- the banner here so the admin form can offer it again later.
CREATE TABLE "pdp_banner_history" (
    "id" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "background" TEXT NOT NULL DEFAULT '',
    "text_color" TEXT NOT NULL DEFAULT '',
    "use_count" INTEGER NOT NULL DEFAULT 1,
    "last_used_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

    CONSTRAINT "pdp_banner_history_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "pdp_banner_history_text_background_text_color_key"
    ON "pdp_banner_history" ("text", "background", "text_color");

CREATE INDEX "pdp_banner_history_last_used_at_idx"
    ON "pdp_banner_history" ("last_used_at");

-- Seed from the banners that are live on products right now.
INSERT INTO "pdp_banner_history" ("id", "text", "background", "text_color")
SELECT gen_random_uuid(), btrim(pdp_banner_text),
       COALESCE(btrim(pdp_banner_background), ''),
       COALESCE(btrim(pdp_banner_text_color), '')
FROM "products"
WHERE pdp_banner_text IS NOT NULL AND btrim(pdp_banner_text) <> ''
ON CONFLICT ("text", "background", "text_color") DO NOTHING;
