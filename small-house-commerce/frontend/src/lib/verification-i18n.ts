import type { AdminI18n, TKey } from "@/lib/admin-i18n";

type Translate = AdminI18n["t"];

/**
 * The shipped verification library is stored with a Chinese title snapshot.
 * The UI translates the known keys, so an English operator reads English while
 * old rows and custom questions keep their recorded text.
 */
const ITEM_KEY: Record<string, TKey> = {
  phone_valid: "verify_item_phone_valid",
  intent: "verify_item_intent",
  name: "verify_item_name",
  recall: "verify_item_recall",
  variant: "verify_item_variant",
  qty: "verify_item_qty",
  multi_items: "verify_item_multi_items",
  addr_area: "verify_item_addr_area",
  addr_street: "verify_item_addr_street",
  addr_mark: "verify_item_addr_mark",
  addr_change: "verify_item_addr_change",
  cod_amount: "verify_item_cod_amount",
  cod_fee: "verify_item_cod_fee",
  deliver_at: "verify_item_deliver_at",
  deliver_req: "verify_item_deliver_req",
  dup: "verify_item_dup",
  mismatch: "verify_item_mismatch",
  flag_review: "verify_item_flag_review",
};

const TEMPLATE_KEY: Record<string, TKey> = {
  cod_basic: "verify_template_cod_basic",
  address_fix: "verify_template_address_fix",
  duplicate_review: "verify_template_duplicate_review",
  multi_variant: "verify_template_multi_variant",
};

export function verificationItemTitle(
  t: Translate,
  itemKey: string | null | undefined,
  fallback: string,
): string {
  const key = itemKey ? ITEM_KEY[itemKey] : undefined;
  return key ? t(key) : fallback;
}

export function verificationTemplateName(
  t: Translate,
  templateKey: string,
  fallback: string,
): string {
  const key = TEMPLATE_KEY[templateKey];
  return key ? t(key) : fallback;
}
