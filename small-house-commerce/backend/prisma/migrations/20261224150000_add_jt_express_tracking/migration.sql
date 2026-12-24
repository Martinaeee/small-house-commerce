-- J&T Express legacy JTS tracking, selected per shipment by an operator.
-- Additive enum values; existing rows keep their current provider/source.
ALTER TYPE "CarrierTrackingProvider" ADD VALUE IF NOT EXISTS 'JT_EXPRESS';
ALTER TYPE "LogisticsEventSource" ADD VALUE IF NOT EXISTS 'JT_EXPRESS';
