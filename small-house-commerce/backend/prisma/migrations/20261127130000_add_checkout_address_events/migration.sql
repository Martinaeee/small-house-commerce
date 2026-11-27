-- Address-dialog funnel events: dialog opened (with trigger), region picker
-- opened, a region level selected, and a submit blocked by validation.
-- Additive enum values; existing rows and queries are untouched.
ALTER TYPE "AnalyticsEventName" ADD VALUE IF NOT EXISTS 'CHECKOUT_REGION_PICKER_OPENED';
ALTER TYPE "AnalyticsEventName" ADD VALUE IF NOT EXISTS 'CHECKOUT_REGION_SELECTED';
ALTER TYPE "AnalyticsEventName" ADD VALUE IF NOT EXISTS 'CHECKOUT_VALIDATION_BLOCKED';
