import type { ProductFormValue } from "@/components/admin/ProductForm";

/** One in-progress /new product form, kept only in this browser. */
export const NEW_PRODUCT_DRAFT_STORAGE_KEY = "luwag:admin:new-product-draft:v1";
export const NEW_PRODUCT_DRAFT_AUTOSAVE_MS = 2 * 60 * 1000;

export interface NewProductDraftRecord {
  version: 1;
  savedAt: string;
  value: ProductFormValue;
}

function defaultStorage(): Storage | undefined {
  try {
    return typeof window === "undefined" ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

function isProductFormValue(value: unknown): value is ProductFormValue {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.name === "string" &&
    typeof record.slug === "string" &&
    Array.isArray(record.images) &&
    Array.isArray(record.detailBlocks) &&
    Array.isArray(record.variants)
  );
}

export function readNewProductDraft(
  storage: Storage | undefined = defaultStorage(),
): NewProductDraftRecord | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(NEW_PRODUCT_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    if (
      record.version !== 1 ||
      typeof record.savedAt !== "string" ||
      !isProductFormValue(record.value)
    ) {
      storage.removeItem(NEW_PRODUCT_DRAFT_STORAGE_KEY);
      return null;
    }
    return { version: 1, savedAt: record.savedAt, value: record.value };
  } catch {
    return null;
  }
}

/** Throws when the browser refuses the write (quota, private mode). */
export function writeNewProductDraft(
  value: ProductFormValue,
  now: Date = new Date(),
  storage: Storage | undefined = defaultStorage(),
): NewProductDraftRecord {
  const record: NewProductDraftRecord = {
    version: 1,
    savedAt: now.toISOString(),
    value,
  };
  if (!storage) throw new Error("Local storage is unavailable.");
  storage.setItem(NEW_PRODUCT_DRAFT_STORAGE_KEY, JSON.stringify(record));
  return record;
}

export function clearNewProductDraft(
  storage: Storage | undefined = defaultStorage(),
): void {
  try {
    storage?.removeItem(NEW_PRODUCT_DRAFT_STORAGE_KEY);
  } catch {
    // Storage unavailable; nothing to clear.
  }
}
