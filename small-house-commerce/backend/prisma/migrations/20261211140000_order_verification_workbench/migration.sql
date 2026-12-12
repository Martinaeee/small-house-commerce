-- Packing-slip printing is its own permission; the permission row and role
-- grants are reconciled at container start by `rbac:reconcile-order-permissions`.
ALTER TYPE "PermissionCode" ADD VALUE IF NOT EXISTS 'ORDER_PACKING_SLIP_PRINT';

-- Customer service works the checklist, it does not decide who gets it.
DELETE FROM "role_permissions" rp
USING "roles" r, "permissions" p
WHERE rp."role_id" = r."id"
  AND rp."permission_id" = p."id"
  AND r."code" = 'CONFIRMOR'
  AND p."code" = 'ORDER_ASSIGN';

-- A contact attempt records how the customer was reached (phone / WhatsApp /
-- SMS). NULL for events written before this column existed.
ALTER TABLE "order_verification_events"
  ADD COLUMN "channel" VARCHAR(16);

-- The stable reason code chosen when customer service cancels an order.
ALTER TABLE "orders"
  ADD COLUMN "cancel_reason" VARCHAR(40);
