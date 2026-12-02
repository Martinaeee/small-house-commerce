import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Prisma takes the field name as the column name unless @map says otherwise.
 * A camelCase field without @map therefore points at a column the migration
 * never created, and every query against it fails at runtime only (the unit
 * tests use fakes). Production caught this once; this pin keeps it caught.
 */
describe('SUNRATE schema column mappings', () => {
  const schema = readFileSync(new URL('./schema/sunrate.prisma', import.meta.url), 'utf8');
  const migration = readFileSync(
    new URL(
      './migrations/20261120150000_add_sunrate_payment_tables/migration.sql',
      import.meta.url,
    ),
    'utf8',
  );

  it('maps the notification fields the migration stores snake_case', () => {
    const model = schema.match(/model SunrateNotificationEvent[\s\S]*?\n}/)?.[0] ?? '';
    expect(model).toMatch(/signatureValid\s+Boolean\s+@map\("signature_valid"\)/);

    const table = migration.match(/CREATE TABLE "sunrate_notification_events"[\s\S]*?\n\);/)?.[0] ?? '';
    for (const column of ['order_num', 'attempt_id', 'signature_valid', 'payload', 'received_at']) {
      expect(table).toContain(`"${column}"`);
    }
  });

  it('maps every camelCase attempt field to its migration column', () => {
    const model = schema.match(/model SunratePaymentAttempt[\s\S]*?\n}/)?.[0] ?? '';
    for (const mapped of [
      'orderId          String               @map("order_id")',
      'paymentId        String?              @unique @map("payment_id")',
      'merchantId       String               @map("merchant_id")',
      'merchantOrderNum String               @unique @map("merchant_order_num")',
      'transId          String?              @map("trans_id")',
      'lastResult       Json?                @map("last_result")',
      'lastQueryAt      DateTime?            @map("last_query_at")',
    ]) {
      expect(model).toContain(mapped);
    }
  });
});
