import { beforeEach, describe, expect, it } from "vitest";
import { emptyProductFormValue } from "@/components/admin/ProductForm";
import {
  NEW_PRODUCT_DRAFT_STORAGE_KEY,
  clearNewProductDraft,
  readNewProductDraft,
  writeNewProductDraft,
} from "./admin-new-product-draft";

describe("admin new-product draft storage", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("round-trips an in-progress form with its save time", () => {
    const value = emptyProductFormValue();
    value.name = "Oak Chair";
    writeNewProductDraft(value, new Date("2026-12-02T03:04:05.000Z"));

    const restored = readNewProductDraft();
    expect(restored?.value.name).toBe("Oak Chair");
    expect(restored?.savedAt).toBe("2026-12-02T03:04:05.000Z");
  });

  it("drops a record written by an unknown schema version", () => {
    localStorage.setItem(
      NEW_PRODUCT_DRAFT_STORAGE_KEY,
      JSON.stringify({
        version: 99,
        savedAt: "2026-12-02T03:04:05.000Z",
        value: { name: "Old" },
      }),
    );
    expect(readNewProductDraft()).toBeNull();
    expect(localStorage.getItem(NEW_PRODUCT_DRAFT_STORAGE_KEY)).toBeNull();
  });

  it("clears the stored draft", () => {
    writeNewProductDraft(emptyProductFormValue());
    clearNewProductDraft();
    expect(readNewProductDraft()).toBeNull();
  });
});
