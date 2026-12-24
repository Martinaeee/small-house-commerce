-- Weekly COD reconciliation email log. The unique week_start makes the
-- Monday 09:00 Asia/Manila report idempotent across scheduler ticks/restarts.
CREATE TABLE "cod_weekly_report_logs" (
  "id" UUID NOT NULL,
  "week_start" TIMESTAMPTZ(3) NOT NULL,
  "week_end" TIMESTAMPTZ(3) NOT NULL,
  "recipient" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'SENDING',
  "order_count" INTEGER NOT NULL DEFAULT 0,
  "total_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "cod_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "error" TEXT,
  "sent_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "cod_weekly_report_logs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "cod_weekly_report_logs_week_start_key"
  ON "cod_weekly_report_logs"("week_start");
