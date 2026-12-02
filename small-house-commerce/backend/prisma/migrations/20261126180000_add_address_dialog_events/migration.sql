-- Address dialog funnel events: whether shoppers open the checkout address
-- dialog at all, and whether closing it leads onward or to abandonment.
ALTER TYPE "AnalyticsEventName" ADD VALUE IF NOT EXISTS 'ADDRESS_DIALOG_OPEN';
ALTER TYPE "AnalyticsEventName" ADD VALUE IF NOT EXISTS 'ADDRESS_DIALOG_CLOSE';
