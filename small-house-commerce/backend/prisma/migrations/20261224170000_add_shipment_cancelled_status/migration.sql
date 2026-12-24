-- A waybill cancelled at the carrier before delivery is neither signed nor
-- returned through RTO acceptance. Additive enum value; existing rows stay.
ALTER TYPE "ShipmentStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';
