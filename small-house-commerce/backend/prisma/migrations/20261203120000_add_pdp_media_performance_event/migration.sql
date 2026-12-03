-- PDP performance samples power the admin media report's real-load numbers.
-- Additive enum value; existing event rows and queries are untouched.
ALTER TYPE "AnalyticsEventName" ADD VALUE IF NOT EXISTS 'PDP_MEDIA_PERFORMANCE';
