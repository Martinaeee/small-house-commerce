-- Storefront interaction alerts for the admin notification bell.
CREATE TYPE "AdminActivityKind" AS ENUM ('REVIEW_HELPFUL', 'REVIEW_REPORT', 'PRODUCT_QUESTION', 'CUSTOMER_REVIEW');

CREATE TABLE "admin_activities" (
    "id" UUID NOT NULL,
    "kind" "AdminActivityKind" NOT NULL,
    "product_id" UUID,
    "review_id" UUID,
    "question_id" UUID,
    "summary" VARCHAR(500),
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_activities_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "admin_activities_read_at_created_at_idx" ON "admin_activities"("read_at", "created_at");

-- Customer-submitted reviews are alerted at the database boundary so any
-- future storefront submission path is covered without extra wiring. Admin
-- seeded reviews (source = 'ADMIN') never fire this trigger.
CREATE OR REPLACE FUNCTION "notify_customer_review_activity"() RETURNS trigger AS $$
BEGIN
    IF NEW."source" = 'CUSTOMER' THEN
        INSERT INTO "admin_activities" ("id", "kind", "product_id", "review_id", "summary", "created_at")
        VALUES (
            gen_random_uuid(),
            'CUSTOMER_REVIEW',
            NEW."product_id",
            NEW."id",
            left(NEW."author_name" || ': ' || NEW."comment", 500),
            now()
        );
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "product_reviews_customer_activity"
AFTER INSERT ON "product_reviews"
FOR EACH ROW EXECUTE FUNCTION "notify_customer_review_activity"();
