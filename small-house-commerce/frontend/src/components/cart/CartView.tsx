"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { CartItem, Product } from "@/lib/api";
import { fetchProduct } from "@/lib/productCache";
import { useDesktopViewport } from "@/components/product/useDesktopViewport";
import { useCart } from "./CartContext";
import {
  CartMobileVariantPicker,
  type CartMobilePickerMode,
} from "./CartMobileVariantPicker";
import { CartRecommendations } from "./CartRecommendations";
import {
  CartLineThumbnail,
  lineOptionsLabel,
} from "./CartOptionPicker";
import { Button, ButtonLink } from "@/components/ui/Button";
import { formatPrice } from "@/components/ui/PriceBox";

/**
 * Cart page — Shopee/Taobao selection model (FRONTEND_SPEC §13):
 * - lines are grouped by product: the product image/title appears once and
 *   every chosen variant sits underneath with its own checkbox, quantity
 *   badge, price, and Remove;
 * - clicking a variant pill opens the Add to Cart picker (QuickAddView on
 *   desktop, the PDP phone bottom sheet on mobile) prefilled with the line's
 *   variant and quantity; Confirm replaces that line;
 * - "Add another variant" opens the same picker in add mode and closes back
 *   to the cart;
 * - unavailable lines (stock 0 or quantity above stock) can't be selected,
 *   show "Out of Stock" / "Only N available", and can only be removed;
 * - the summary and the checkout CTA count selected lines only.
 *
 * Selection persists per cart id in localStorage and defaults to "all
 * checkable selected". The backend checkout accepts an explicit item subset,
 * so no backend change is required.
 */

function selectionKey(cartId: string) {
  return `cartSelection:${cartId}`;
}

/**
 * Persisted decision: `selected` are the checked line ids; `decided` is every
 * checkable line id the visitor had on screen when the choice was saved. A new
 * line added from the PDP is in neither set and therefore defaults to
 * selected, matching Shopee/Taobao. Legacy values were plain string arrays.
 */
type SavedSelection = { selected: string[]; decided: string[] };

function loadSelection(cartId: string): SavedSelection | string[] | null {
  try {
    const raw = window.localStorage.getItem(selectionKey(cartId));
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) {
      return parsed.filter((x): x is string => typeof x === "string");
    }
    if (
      parsed &&
      typeof parsed === "object" &&
      Array.isArray((parsed as SavedSelection).selected) &&
      Array.isArray((parsed as SavedSelection).decided)
    ) {
      const strings = (xs: unknown[]) => xs.filter((x): x is string => typeof x === "string");
      return {
        selected: strings((parsed as SavedSelection).selected),
        decided: strings((parsed as SavedSelection).decided),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function saveSelection(
  cartId: string,
  selected: readonly string[],
  decided: readonly string[],
) {
  try {
    const value: SavedSelection = { selected: [...selected], decided: [...decided] };
    window.localStorage.setItem(selectionKey(cartId), JSON.stringify(value));
  } catch {
    /* private mode etc. — selection just won't persist */
  }
}

/** Brand-styled tri-state checkbox (checked / mixed / unchecked). */
function CheckBox({
  state,
  disabled = false,
  onToggle,
  ariaLabel,
}: {
  state: boolean | "mixed";
  disabled?: boolean;
  onToggle: () => void;
  ariaLabel: string;
}) {
  const active = state !== false;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={state === "mixed" ? "mixed" : state}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onToggle}
      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] border transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        active
          ? "border-cta bg-cta text-cta-foreground"
          : "border-ink-muted bg-card text-transparent hover:border-cta"
      }`}
    >
      {state === "mixed" ? (
        <svg viewBox="0 0 16 16" className="h-3 w-3" aria-hidden>
          <path d="M3 8h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      ) : (
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden>
          <path
            d="M3.5 8.5 7 12l5.5-7"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        </svg>
      )}
    </button>
  );
}

function ItemThumb({ item }: { item: CartItem }) {
  return (
    <Link
      href={`/products/${item.productSlug}`}
      className={`block shrink-0 ${item.unavailable ? "opacity-60 grayscale" : ""}`}
      aria-label={item.productName}
    >
      {/* Enriched summary thumbnail (IMAGE or VIDEO) — never a product fetch. */}
      <CartLineThumbnail item={item} className="h-16 w-16 sm:h-20 sm:w-20" />
    </Link>
  );
}

interface CartGroup {
  productSlug: string;
  productName: string;
  items: CartItem[];
}

function groupCartItems(items: CartItem[]): CartGroup[] {
  const groups = new Map<string, CartGroup>();
  for (const item of items) {
    const existing = groups.get(item.productSlug);
    if (existing) {
      existing.items.push(item);
    } else {
      groups.set(item.productSlug, {
        productSlug: item.productSlug,
        productName: item.productName,
        items: [item],
      });
    }
  }
  return [...groups.values()];
}

/**
 * A disabled product keeps its stock row, so availability alone would show
 * "Only 6 available" for something that can never be checked out. Prefer the
 * backend's reason; fall back to the old stock-based wording for summaries
 * fetched before the field existed.
 */
function unavailableLabel(item: CartItem): string | null {
  switch (item.unavailableReason) {
    case "DELISTED":
      return "Delisted — no longer available";
    case "OUT_OF_STOCK":
      return "Out of Stock";
    case "INSUFFICIENT_STOCK":
      return `Only ${item.availableInventory} available`;
    case "UNAVAILABLE":
      return "Unavailable";
    default:
      if (!item.unavailable) return null;
      return item.availableInventory <= 0
        ? "Out of Stock"
        : `Only ${item.availableInventory} available`;
  }
}

function totalsFor(items: CartItem[]) {
  // Selling-price subtotal: compareAtPrice is only a strikethrough reference,
  // not a discount deducted again at checkout. The reference total shown
  // under the real total sums that strikethrough price across selected lines.
  let subtotal = 0;
  let compareAtTotal = 0;
  for (const item of items) {
    if (item.unitPrice === null) continue;
    subtotal += item.unitPrice * item.quantity;
    const reference = item.compareAtPrice ?? item.unitPrice;
    if (reference > item.unitPrice) {
      compareAtTotal += reference * item.quantity;
    }
  }
  return { subtotal, compareAtTotal, discount: 0, total: subtotal };
}

export function CartView() {
  const router = useRouter();
  const desktop = useDesktopViewport();
  const {
    cart,
    loading,
    error: loadError,
    reload,
    removeItem,
    removeItems,
    openChangeOptions,
    openPicker,
  } = useCart();
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openingKey, setOpeningKey] = useState<string | null>(null);
  const [mobilePicker, setMobilePicker] = useState<{
    product: Product;
    mode: CartMobilePickerMode;
    targetItem: CartItem | null;
  } | null>(null);

  const loadedCartRef = useRef<string | null>(null);
  const seenItemsRef = useRef<Set<string>>(new Set());
  const pickerOpeningRef = useRef(false);
  const mobileTriggerRef = useRef<HTMLElement | null>(null);
  const mobilePickerWasOpenRef = useRef(false);

  const closeMobilePicker = useCallback(() => setMobilePicker(null), []);

  useEffect(() => {
    if (mobilePickerWasOpenRef.current && !mobilePicker) {
      const trigger = mobileTriggerRef.current;
      mobileTriggerRef.current = null;
      trigger?.focus();
    }
    mobilePickerWasOpenRef.current = Boolean(mobilePicker);
  }, [mobilePicker]);

  // Reconcile selection with every fresh cart summary: stored choice on first
  // load (default = all checkable), auto-select newly added lines, drop lines
  // that vanished or became unavailable.
  useEffect(() => {
    if (!cart) return;
    const checkableIds = () =>
      cart.items.filter((item) => !item.unavailable).map((item) => item.itemId);
    const persist = (next: Set<string>) =>
      saveSelection(cart.cartId, [...next], checkableIds());

    if (loadedCartRef.current !== cart.cartId) {
      loadedCartRef.current = cart.cartId;
      seenItemsRef.current = new Set(cart.items.map((item) => item.itemId));
      const checkable = new Set(checkableIds());
      const stored = loadSelection(cart.cartId);
      // Lines the visitor never decided on (added from the PDP after the last
      // cart visit) default to selected; legacy string[] values select all.
      const initial =
        stored == null
          ? [...checkable]
          : Array.isArray(stored)
            ? [...checkable]
            : [...checkable].filter(
                (id) =>
                  !stored.decided.includes(id) || stored.selected.includes(id),
              );
      const next = new Set(initial);
      persist(next);
      setSelection(next);
      return;
    }

    setSelection((prev) => {
      const next = new Set(prev);
      let changed = false;
      const currentIds = new Set(cart.items.map((item) => item.itemId));
      for (const id of [...next]) {
        if (!currentIds.has(id)) {
          next.delete(id);
          changed = true;
        }
      }
      for (const item of cart.items) {
        if (!seenItemsRef.current.has(item.itemId)) {
          seenItemsRef.current.add(item.itemId);
          if (!item.unavailable) {
            next.add(item.itemId);
            changed = true;
          }
        }
        if (item.unavailable && next.has(item.itemId)) {
          next.delete(item.itemId);
          changed = true;
        }
      }
      if (changed) persist(next);
      return changed ? next : prev;
    });
  }, [cart]);

  if (loading) {
    return <p className="py-16 text-center text-ink-secondary">Loading your cart…</p>;
  }

  if (!cart && loadError) {
    // F01: a failed read is not an empty cart. Keep the stored cart id and
    // offer a retry instead of telling the shopper their cart is empty.
    return (
      <div className="mx-auto flex max-w-[600px] flex-col items-center gap-4 px-4 py-16 text-center">
        <h1 className="text-3xl font-semibold text-ink">Your Cart</h1>
        <p role="alert" data-testid="cart-load-error" className="text-ink-secondary">
          {loadError}
        </p>
        <button
          type="button"
          onClick={() => void reload()}
          className="inline-flex h-12 items-center justify-center rounded-lg bg-cta px-6 text-base font-semibold text-cta-foreground hover:bg-cta-hover"
        >
          Try again
        </button>
      </div>
    );
  }

  if (!cart || cart.items.length === 0) {
    return (
      <div className="mx-auto flex max-w-[600px] flex-col items-center gap-4 px-4 py-16 text-center">
        <h1 className="text-3xl font-semibold text-ink">Your Cart</h1>
        <p className="text-ink-secondary">Your cart is empty.</p>
        <ButtonLink href="/collections/best-sellers" variant="primary">
          Start Shopping
        </ButtonLink>
      </div>
    );
  }

  const checkableItems = cart.items.filter((item) => !item.unavailable);
  const selectedItems = cart.items.filter((item) => selection.has(item.itemId));
  const selectedIds = selectedItems.map((item) => item.itemId);
  const selectedCount = selectedItems.length;
  const selectedPieces = selectedItems.reduce((sum, item) => sum + item.quantity, 0);
  const allState: boolean | "mixed" =
    checkableItems.length > 0 && selectedIds.length === checkableItems.length
      ? true
      : selectedIds.length > 0
        ? "mixed"
        : false;
  const selectedTotals = totalsFor(selectedItems);
  const unavailableItems = cart.items.filter((item) => item.unavailable);
  const unavailableCount = unavailableItems.length;
  const unselectedCount = checkableItems.length - selectedCount;
  const groups = groupCartItems(cart.items);

  function toggleItem(item: CartItem) {
    if (item.unavailable) return;
    setSelection((prev) => {
      const next = new Set(prev);
      if (next.has(item.itemId)) next.delete(item.itemId);
      else next.add(item.itemId);
      saveSelection(cart!.cartId, [...next], checkableItems.map((i) => i.itemId));
      return next;
    });
  }

  function toggleAll() {
    if (!cart) return;
    setSelection((prev) => {
      const allSelected = checkableItems.length > 0 &&
        checkableItems.every((item) => prev.has(item.itemId));
      const next = new Set(allSelected ? [] : checkableItems.map((item) => item.itemId));
      saveSelection(cart.cartId, [...next], checkableItems.map((item) => item.itemId));
      return next;
    });
  }

  async function remove(item: CartItem) {
    setError(null);
    setBusyId(item.itemId);
    try {
      await removeItem(item.itemId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not remove item");
    } finally {
      setBusyId(null);
    }
  }

  async function removeUnavailable() {
    if (unavailableItems.length === 0) return;
    setError(null);
    setBulkBusy(true);
    try {
      await removeItems(unavailableItems.map((item) => item.itemId));
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not remove unavailable items",
      );
    } finally {
      setBulkBusy(false);
    }
  }

  async function openVariantPicker(item: CartItem, trigger: HTMLElement | null) {
    if (pickerOpeningRef.current || busyId || bulkBusy) return;
    setError(null);
    if (desktop) {
      openChangeOptions(item, trigger);
      return;
    }
    pickerOpeningRef.current = true;
    setOpeningKey(item.itemId);
    mobileTriggerRef.current = trigger;
    try {
      const product = await fetchProduct(item.productSlug);
      if (!product) {
        setError(
          "Sorry, we couldn't load the options for this item. Please try again.",
        );
        return;
      }
      setMobilePicker({ product, mode: "change", targetItem: item });
    } catch {
      setError(
        "Sorry, we couldn't load the options for this item. Please try again.",
      );
    } finally {
      pickerOpeningRef.current = false;
      setOpeningKey(null);
    }
  }

  async function openAddAnother(group: CartGroup, trigger: HTMLElement | null) {
    if (pickerOpeningRef.current || busyId || bulkBusy) return;
    setError(null);
    pickerOpeningRef.current = true;
    setOpeningKey(group.productSlug);
    mobileTriggerRef.current = trigger;
    try {
      const product = await fetchProduct(group.productSlug);
      if (!product) {
        setError(
          "Sorry, we couldn't load the options for this item. Please try again.",
        );
        return;
      }
      if (desktop) {
        openPicker(product, {
          initialVariantId: null,
          initialQuantity: 1,
          intent: "ADD_TO_CART",
          closeOnAdded: true,
          opener: trigger,
        });
      } else {
        setMobilePicker({ product, mode: "add", targetItem: null });
      }
    } catch {
      setError(
        "Sorry, we couldn't load the options for this item. Please try again.",
      );
    } finally {
      pickerOpeningRef.current = false;
      setOpeningKey(null);
    }
  }

  function proceedToCheckout() {
    if (selectedCount === 0) return;
    router.push(`/checkout?items=${encodeURIComponent(selectedIds.join(","))}`);
  }

  return (
    <div className="mx-auto max-w-[1200px] px-4 pb-28 pt-5 sm:px-6 sm:pt-8 md:pb-10">
      <h1 className="mb-4 text-3xl font-semibold text-ink lg:mb-6">Your Cart</h1>

      {loadError && (
        <p
          role="alert"
          data-testid="cart-load-error"
          className="mb-4 flex items-center gap-3 rounded-lg border border-sale/40 bg-sale/5 px-3 py-2 text-sm text-sale"
        >
          <span className="flex-1">{loadError}</span>
          <button
            type="button"
            onClick={() => void reload()}
            className="font-semibold underline hover:no-underline"
          >
            Retry
          </button>
        </p>
      )}

      {error && (
        <p role="alert" className="mb-4 rounded-lg border border-sale/40 bg-sale/5 px-3 py-2 text-sm text-sale">
          {error}
        </p>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 lg:gap-8">
        <div className="flex flex-col lg:col-span-2">
          {/* Select-all toolbar */}
          <div className="flex items-center gap-3 border-b border-border pb-3">
            <CheckBox
              state={allState}
              onToggle={toggleAll}
              ariaLabel="Select all items"
            />
            <span className="text-sm font-medium text-ink">Select all</span>
            <span className="ml-auto text-xs text-ink-muted">
              {cart.items.length} {cart.items.length === 1 ? "item" : "items"} in cart
            </span>
          </div>

          {unavailableCount > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-sale/40 bg-sale/5 px-4 py-3">
              <p className="min-w-0 flex-1 text-sm text-sale">
                {unavailableCount === 1
                  ? "1 item can't be checked out."
                  : `${unavailableCount} items can't be checked out.`}{" "}
                Remove {unavailableCount === 1 ? "it" : "them"} to continue.
              </p>
              <button
                type="button"
                onClick={() => void removeUnavailable()}
                disabled={bulkBusy}
                className="shrink-0 rounded-lg bg-sale px-4 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {bulkBusy ? "Removing…" : "Remove unavailable"}
              </button>
            </div>
          )}

          <ul className="flex flex-col">
            {groups.map((group) => {
              const first = group.items[0];
              const headerItem =
                group.items.find((item) => !item.unavailable) ?? first;
              const allDelisted = group.items.every(
                (item) => item.unavailableReason === "DELISTED",
              );
              return (
                <li
                  key={group.productSlug}
                  data-testid={`cart-group-${group.productSlug}`}
                  className="border-b border-border py-4 last:border-b-0 sm:py-5"
                >
                  <div className="flex gap-3 sm:gap-4">
                    <ItemThumb item={headerItem} />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <Link
                          href={`/products/${group.productSlug}`}
                          className="line-clamp-2 text-[15px] font-semibold leading-snug text-ink hover:text-cta"
                        >
                          {group.productName}
                        </Link>
                        <span
                          data-testid={`line-shipping-${headerItem.itemId}`}
                          className="inline-flex shrink-0 items-center gap-1 rounded bg-primary-light/50 px-1.5 py-0.5 text-[11px] font-medium text-cta"
                        >
                          <svg
                            viewBox="0 0 24 24"
                            className="h-3 w-3 shrink-0"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.8"
                            aria-hidden="true"
                          >
                            <path d="M1 4h14v13H1zM15 9h4l4 5v3h-8" strokeLinejoin="round" />
                            <circle cx="5" cy="19" r="2" />
                            <circle cx="19" cy="19" r="2" />
                          </svg>
                          Free Shipping
                        </span>
                      </div>

                      <div className="mt-2.5 flex flex-col gap-3">
                        {group.items.map((item) => {
                          const statusLabel = unavailableLabel(item);
                          const selected = selection.has(item.itemId);
                          const linePrice =
                            item.unitPrice === null ? null : item.unitPrice * item.quantity;
                          const compareLinePrice =
                            item.unitPrice !== null &&
                            item.compareAtPrice !== null &&
                            item.compareAtPrice > item.unitPrice
                              ? item.compareAtPrice * item.quantity
                              : null;
                          const opening = openingKey === item.itemId;
                          return (
                            <div
                              key={item.itemId}
                              data-testid={`cart-line-${item.itemId}`}
                              className="flex items-start gap-2.5"
                            >
                              <div className="flex h-7 items-center">
                                <CheckBox
                                  state={selected}
                                  disabled={item.unavailable}
                                  onToggle={() => toggleItem(item)}
                                  ariaLabel={`Select ${item.productName}: ${lineOptionsLabel(item)}`}
                                />
                              </div>

                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-start gap-x-2 gap-y-1.5">
                                  <div className="min-w-0 max-w-full">
                                    <button
                                      type="button"
                                      onClick={(event) =>
                                        void openVariantPicker(item, event.currentTarget)
                                      }
                                      disabled={
                                        busyId === item.itemId ||
                                        bulkBusy ||
                                        item.unavailableReason === "DELISTED"
                                      }
                                      aria-label={`Change options for ${item.productName}: ${lineOptionsLabel(item)}, quantity ${item.quantity}`}
                                      aria-busy={opening || undefined}
                                      data-testid={`line-options-button-${item.itemId}`}
                                      className={`inline-flex max-w-full items-center gap-1.5 rounded-md border border-border/80 bg-card px-2 py-1 text-left text-xs text-ink-secondary transition-colors hover:border-cta hover:text-cta disabled:cursor-not-allowed disabled:opacity-50 ${
                                        opening ? "opacity-60" : ""
                                      }`}
                                    >
                                      <span
                                        className="min-w-0 break-words"
                                        data-testid={`line-options-${item.itemId}`}
                                      >
                                        {lineOptionsLabel(item)}
                                        <span className="sr-only"> · SKU: {item.skuCode}</span>
                                      </span>
                                      <span
                                        className="shrink-0 font-semibold text-ink"
                                        data-testid={`line-quantity-${item.itemId}`}
                                      >
                                        ×{item.quantity}
                                      </span>
                                      <svg
                                        viewBox="0 0 16 16"
                                        className="h-3 w-3 shrink-0"
                                        fill="none"
                                        stroke="currentColor"
                                        strokeWidth="1.8"
                                        aria-hidden="true"
                                      >
                                        <path
                                          d="m6 3.5 4.5 4.5L6 12.5"
                                          strokeLinecap="round"
                                          strokeLinejoin="round"
                                        />
                                      </svg>
                                    </button>
                                    {statusLabel && (
                                      <p
                                        className="mt-1 text-xs font-semibold text-sale"
                                        data-testid={`item-status-${item.itemId}`}
                                      >
                                        {statusLabel}
                                      </p>
                                    )}
                                  </div>

                                  <div className="ml-auto shrink-0 text-right">
                                    {linePrice !== null && (
                                      <>
                                        <div className="text-[15px] font-bold leading-tight text-sale">
                                          {formatPrice(linePrice)}
                                        </div>
                                        {compareLinePrice !== null && (
                                          <div
                                            data-testid={`line-compare-${item.itemId}`}
                                            className="mt-0.5 text-[11px] text-ink-muted line-through"
                                          >
                                            {formatPrice(compareLinePrice)}
                                          </div>
                                        )}
                                      </>
                                    )}
                                  </div>
                                </div>

                                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink-muted">
                                  {item.unitPrice !== null && item.quantity > 1 && (
                                    <span>{formatPrice(item.unitPrice)} each</span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => void remove(item)}
                                    disabled={busyId === item.itemId || bulkBusy}
                                    aria-label={`Remove ${item.productName}: ${lineOptionsLabel(item)}`}
                                    className={`ml-auto text-xs disabled:opacity-50 ${
                                      item.unavailable
                                        ? "font-semibold text-sale hover:underline"
                                        : "text-ink-muted hover:text-sale"
                                    }`}
                                  >
                                    Remove
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <button
                        type="button"
                        onClick={(event) =>
                          void openAddAnother(group, event.currentTarget)
                        }
                        disabled={allDelisted || bulkBusy}
                        aria-label={`Add another variant of ${group.productName}`}
                        aria-busy={openingKey === group.productSlug || undefined}
                        data-testid={`add-another-${group.productSlug}`}
                        className={`mt-2.5 inline-flex items-center gap-0.5 text-xs font-medium text-ink-secondary transition-colors hover:text-cta disabled:cursor-not-allowed disabled:opacity-50 ${
                          openingKey === group.productSlug ? "opacity-60" : ""
                        }`}
                      >
                        {openingKey === group.productSlug ? "Loading…" : "Add another variant"}
                        {openingKey !== group.productSlug && (
                          <span aria-hidden="true">+</span>
                        )}
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>

          <CartRecommendations />
        </div>

        {/* Summary — selected lines only, desktop only */}
        <aside className="hidden h-fit rounded-lg border border-border bg-card p-5 lg:sticky lg:top-24 lg:block">
          <h2 className="mb-4 text-lg font-semibold text-ink">Order Summary</h2>
          <dl className="flex flex-col gap-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-ink-secondary">
                Subtotal{selectedCount > 0 && ` (${selectedPieces})`}
              </dt>
              <dd className="font-medium text-ink">{formatPrice(selectedTotals.subtotal)}</dd>
            </div>
            {selectedTotals.discount > 0 && (
              <div className="flex justify-between">
                <dt className="text-ink-secondary">Discount</dt>
                <dd className="font-medium text-sale">−{formatPrice(selectedTotals.discount)}</dd>
              </div>
            )}
            <div className="flex justify-between">
              <dt className="text-ink-secondary">Shipping</dt>
              <dd className="font-semibold text-ink">Free</dd>
            </div>
            <div className="flex justify-between border-t border-border pt-3 text-base">
              <dt className="font-semibold text-ink">Total</dt>
              <dd className="font-bold text-ink">{formatPrice(selectedTotals.total)}</dd>
            </div>
            {selectedTotals.compareAtTotal > selectedTotals.total && (
              <div className="flex justify-between text-xs">
                <dt className="text-ink-muted">Original price</dt>
                <dd className="text-ink-muted line-through">
                  {formatPrice(selectedTotals.compareAtTotal)}
                </dd>
              </div>
            )}
          </dl>

          {unselectedCount > 0 && (
            <p className="mt-3 text-xs text-ink-muted">
              {unselectedCount} {unselectedCount === 1 ? "item is" : "items are"} not selected and
              will stay in your cart.
            </p>
          )}
          {unavailableCount > 0 && (
            <p className="mt-1 text-xs text-ink-muted">
              {unavailableCount} unavailable{" "}
              {unavailableCount === 1 ? "item is" : "items are"} saved in your
              cart but can&apos;t be checked out.
            </p>
          )}

          <Button
            onClick={proceedToCheckout}
            disabled={selectedCount === 0}
            className="mt-4 w-full"
            data-testid="proceed-checkout"
          >
            {selectedCount > 0 ? `Proceed to Checkout (${selectedCount})` : "Proceed to Checkout"}
          </Button>
          <p className="mt-3 text-center text-xs text-ink-muted">
            Cash on Delivery · Pay when your order arrives
          </p>
        </aside>
      </div>

      {/* Mobile fixed checkout bar */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:hidden">
        <div className="mx-auto flex max-w-[1200px] items-center gap-3">
          <div className="flex items-center gap-2 text-sm text-ink">
            <CheckBox state={allState} onToggle={toggleAll} ariaLabel="Select all items" />
            <button type="button" onClick={toggleAll} className="font-medium">
              All
            </button>
          </div>
          <div className="ml-auto text-right">
            <p className="text-xs text-ink-muted">Total</p>
            <p className="text-base font-bold text-ink">{formatPrice(selectedTotals.total)}</p>
            {selectedTotals.compareAtTotal > selectedTotals.total && (
              <p className="text-xs text-ink-muted line-through">
                {formatPrice(selectedTotals.compareAtTotal)}
              </p>
            )}
          </div>
          <Button
            onClick={proceedToCheckout}
            disabled={selectedCount === 0}
            size="md"
            className="shrink-0"
            data-testid="mobile-checkout"
          >
            CHECK OUT{selectedCount > 0 ? ` (${selectedCount})` : ""}
          </Button>
        </div>
      </div>

      {mobilePicker && (
        <CartMobileVariantPicker
          product={mobilePicker.product}
          mode={mobilePicker.mode}
          targetItem={mobilePicker.targetItem}
          onClose={closeMobilePicker}
          onDone={closeMobilePicker}
        />
      )}
    </div>
  );
}
