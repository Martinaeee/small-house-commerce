-- The checklist can correct the shipping address while verifying it. The
-- event keeps that fact in the append-only verification log so the list can
-- show "address updated" without re-reading the address snapshot.
ALTER TYPE "VerificationEventType" ADD VALUE IF NOT EXISTS 'ADDRESS_UPDATED';
