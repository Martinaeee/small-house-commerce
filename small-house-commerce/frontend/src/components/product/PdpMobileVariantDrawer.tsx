"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PaymentMethodId, ProductImage } from "@/lib/api";
import { optimizedUploadImage } from "@/lib/image-url";
import { comparePositionThenId } from "@/lib/product-selection";
import { formatEstimatedArrival } from "@/lib/delivery-estimate";
import { formatPrice, PriceBox } from "@/components/ui/PriceBox";
import { Button } from "@/components/ui/Button";
import { RestockNotifyAction } from "@/components/back-in-stock/RestockNotifyAction";
import { useSiteSettings } from "@/components/site/SiteSettingsProvider";
import { usePaymentMethods, PaymentMethodSelector } from "@/components/checkout/PaymentMethodSelector";
import { CheckoutAddressDialog } from "@/components/checkout/CheckoutAddressDialog";
import { DeliveryAddressCard } from "@/components/checkout/DeliveryAddressCard";
import { usePdpPurchase } from "./PdpPurchaseProvider";
import {
  readCheckoutDraft,
  writeCheckoutDraft,
  type CheckoutDraft,
  type CheckoutDraftSelection,
} from "@/lib/checkoutDraft";
import {
  onNewsletterCodeGranted,
  readStoredNewsletterCode,
  requestNewsletterOffer,
} from "@/components/newsletter/newsletterOfferChannel";
import {
  CUSTOMER_SERVICE_PHONE,
  CUSTOMER_SERVICE_PHONE_TEL,
} from "@/lib/support-contact";
import { deliveryAddressFromDraft, usePdpDrawerAddress } from "./usePdpDrawerAddress";
import { PdpGalleryViewer } from "./PdpGalleryViewer";
import { buildVariantRows, type VariantRow } from "./pdp-variant-rows";
import styles from "./PdpMobile.module.css";

type Intent = "ADD_TO_CART" | "ORDER_NOW";

export interface DrawerSelectedItem {
  variantId: string;
  skuId: string;
  name: string;
  quantity: number;
  price: number;
  compareAt: number | null;
}

/** "-₱99" from the configured "Subscribe and get ₱99 off…" title. */
export function newsletterOfferDiscountLabel(title: string): string | null {
  const match = title.match(/(?:₱|PHP\s*|P)\s*([\d,]+(?:\.\d+)?)/i);
  if (!match) return null;
  return `-₱${match[1].replace(/\.00$/, "")}`;
}

function DrawerSubscribeOffer({
  busy,
  grantedCode,
}: {
  busy: boolean;
  grantedCode: string | null;
}) {
  const settings = useSiteSettings();
  const title =
    typeof settings.newsletterOfferTitle === "string"
      ? settings.newsletterOfferTitle.trim()
      : "";
  if (!settings.newsletterOfferAvailable || title === "") return null;
  const label = newsletterOfferDiscountLabel(title);

  if (grantedCode) {
    return (
      <div
        data-testid="drawer-subscribe-offer"
        data-applied="true"
        role="status"
        className="mt-1.5 flex w-full items-center gap-2 rounded-lg border border-cta/30 bg-primary-light/60 px-2.5 py-1.5"
      >
        <span className="shrink-0 rounded bg-sale px-1.5 py-0.5 text-[11px] font-bold leading-none text-white">
          {label ?? "OFFER"}
        </span>
        <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium leading-snug text-cta">
          Subscriber discount applied
        </span>
        <svg
          viewBox="0 0 16 16"
          aria-hidden="true"
          className="h-3.5 w-3.5 shrink-0 text-cta"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.2}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m3.5 8.5 3 3 6-6" />
        </svg>
      </div>
    );
  }

  return (
    <button
      type="button"
      data-testid="drawer-subscribe-offer"
      aria-label={title}
      disabled={busy}
      onClick={() => requestNewsletterOffer()}
      className="mt-1.5 flex w-full items-center gap-2 rounded-lg border border-sale/25 bg-sale/5 px-2.5 py-1.5 text-left transition-colors hover:bg-sale/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta disabled:opacity-60"
    >
      <span className="shrink-0 rounded bg-sale px-1.5 py-0.5 text-[11px] font-bold leading-none text-white">
        {label ?? "OFFER"}
      </span>
      <span className="min-w-0 flex-1 truncate text-[11.5px] font-semibold leading-snug text-ink">
        Subscribe &amp; save
      </span>
      <span className="shrink-0 rounded-full bg-cta px-2 py-0.5 text-[10.5px] font-semibold leading-none text-cta-foreground">
        Use
      </span>
    </button>
  );
}

function matchingDraftSelection(
  draft: CheckoutDraft | null,
  productSlug: string,
): CheckoutDraftSelection | null {
  const selection = draft?.selection;
  if (!selection || selection.kind !== "PDP_INLINE") return null;
  return selection.productSlug === productSlug ? selection : null;
}

function chooseActiveVariantId(
  rows: readonly VariantRow[],
  productSlug: string,
  draft: CheckoutDraft | null,
  resolvedVariantId: string | null,
  displayVariantId: string | null,
): string {
  if (rows.length === 0) return "";
  const draftSelection = matchingDraftSelection(draft, productSlug);
  if (draftSelection) {
    for (const item of draftSelection.items) {
      const row = rows.find((candidate) => candidate.skuId === item.skuId);
      if (row) return row.variant.id;
    }
  }
  if (resolvedVariantId && rows.some((row) => row.variant.id === resolvedVariantId)) {
    return resolvedVariantId;
  }
  if (displayVariantId && rows.some((row) => row.variant.id === displayVariantId)) {
    return displayVariantId;
  }
  return (rows.find((row) => row.available > 0) ?? rows[0]).variant.id;
}

function initialQuantities(
  rows: readonly VariantRow[],
  activeVariantId: string,
  productSlug: string,
  draft: CheckoutDraft | null,
  resolvedVariantId: string | null,
  primaryQuantity: number,
  singleSelection: boolean,
): Record<string, number> {
  const quantities: Record<string, number> = {};
  for (const row of rows) quantities[row.variant.id] = 0;

  const draftSelection = matchingDraftSelection(draft, productSlug);
  if (draftSelection && !singleSelection) {
    let restored = false;
    for (const item of draftSelection.items) {
      const row = rows.find((candidate) => candidate.skuId === item.skuId);
      if (!row) continue;
      const max = Math.min(99, Math.max(0, row.available));
      const quantity = Math.min(max, Math.max(0, Math.trunc(item.quantity)));
      if (quantity > 0) {
        quantities[row.variant.id] = quantity;
        restored = true;
      }
    }
    if (restored) return quantities;
  }

  const activeRow = rows.find((row) => row.variant.id === activeVariantId);
  if (!activeRow) return quantities;
  const max = Math.min(99, Math.max(0, activeRow.available));
  if (max <= 0) return quantities;
  const wanted =
    resolvedVariantId === activeRow.variant.id ? Math.max(1, primaryQuantity) : 1;
  quantities[activeRow.variant.id] = Math.min(wanted, max);
  return quantities;
}

function ThumbPlaceholder() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="m5 17 4.5-4 3.5 3 2.5-2 3.5 3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function PdpMobileVariantDrawer({
  intent = null,
  busy,
  image,
  galleryImages = [],
  notice,
  payment,
  onPaymentChange,
  onIntent,
  onClose,
  onRestockSaved,
  singleSelection = false,
  restoreDraft = true,
  startEmpty = false,
  confirmLabel = "ADD TO CART",
}: {
  intent?: Intent | null;
  busy: boolean;
  image: ProductImage | null;
  galleryImages?: readonly ProductImage[];
  notice: string | null;
  /** The payment chosen here rides into checkout with the order. */
  payment: PaymentMethodId;
  onPaymentChange(method: PaymentMethodId): void;
  onIntent(intent: Intent, items: DrawerSelectedItem[]): void;
  onClose(): void;
  onRestockSaved?(): Promise<void>;
  /** Cart editing picks one variant: selecting a row clears the others. */
  singleSelection?: boolean;
  /** Cart pickers start from the cart data, never an unrelated checkout draft. */
  restoreDraft?: boolean;
  /** Cart "add another" starts with nothing picked when there is a choice. */
  startEmpty?: boolean;
  confirmLabel?: string;
}) {
  const {
    product,
    primaryLine,
    primaryDerived,
    selectOption,
    setQuantity,
  } = usePdpPurchase();
  const paymentMethods = usePaymentMethods();
  const { backInStockEnabled, messengerUrl, supportEmail } = useSiteSettings();
  const panel = useRef<HTMLDivElement>(null);
  const locked = useRef(busy);
  const [initialDraft] = useState<CheckoutDraft | null>(() =>
    restoreDraft ? readCheckoutDraft() : null,
  );
  const [notes, setNotes] = useState(() => initialDraft?.customerNote ?? "");
  const [initialAddress] = useState(() =>
    deliveryAddressFromDraft(initialDraft?.customer),
  );
  const {
    values: details,
    addressReady,
    errors,
    postalLookup,
    locating,
    locationError,
    locationNotice,
    setField,
    handleProvinceChange,
    handleCityChange,
    handleBarangayChange,
    handleUseMyLocation,
    validateAddress,
  } = usePdpDrawerAddress(initialAddress);
  const [addressOpen, setAddressOpen] = useState(false);
  const addressAutoOpenedRef = useRef(false);
  const [grantedCode, setGrantedCode] = useState<string | null>(() => readStoredNewsletterCode());
  const [galleryOpen, setGalleryOpen] = useState(false);
  const closeGallery = useCallback(() => setGalleryOpen(false), []);
  const rows = useMemo(() => buildVariantRows(product), [product]);
  const [selection, setSelection] = useState(() => {
    const activeVariantId = chooseActiveVariantId(
      rows,
      product.slug,
      initialDraft,
      primaryDerived.resolvedVariant?.id ?? null,
      primaryDerived.displayVariant?.id ?? null,
    );
    const initial = initialQuantities(
      rows,
      activeVariantId,
      product.slug,
      initialDraft,
      primaryDerived.resolvedVariant?.id ?? null,
      primaryLine.quantity,
      singleSelection,
    );
    if (startEmpty && rows.length > 1) {
      for (const row of rows) initial[row.variant.id] = 0;
    }
    if (singleSelection) {
      for (const row of rows) {
        if (row.variant.id !== activeVariantId) initial[row.variant.id] = 0;
      }
    }
    return {
      activeVariantId,
      quantities: initial,
    };
  });
  const { activeVariantId, quantities } = selection;
  const activeRow = rows.find((row) => row.variant.id === activeVariantId) ?? rows[0] ?? null;

  useEffect(() => onNewsletterCodeGranted((code) => setGrantedCode(code)), []);
  useEffect(() => { locked.current = busy; }, [busy]);
  useEffect(() => {
    if (addressAutoOpenedRef.current) return;
    if (intent !== "ORDER_NOW" || addressReady) return;
    const timer = window.setTimeout(() => {
      addressAutoOpenedRef.current = true;
      setAddressOpen(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [intent, addressReady]);
  useEffect(() => {
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (document.getElementById("checkout-address-title")) return;
      if (event.key === "Escape" && !locked.current) { event.preventDefault(); onClose(); }
      if (event.key !== "Tab") return;
      const items = [...(panel.current?.querySelectorAll<HTMLElement>("button:not(:disabled), a[href], input:not(:disabled)") ?? [])];
      const first = items[0], last = items.at(-1);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = before; document.removeEventListener("keydown", onKey); };
  }, [onClose]);

  const showDeliveryDetails = intent !== "ADD_TO_CART";
  const selectedItems: DrawerSelectedItem[] = rows.flatMap((row) => {
    const quantity = quantities[row.variant.id] ?? 0;
    if (quantity <= 0) return [];
    return [{
      variantId: row.variant.id,
      skuId: row.skuId,
      name: row.variant.name,
      quantity,
      price: row.price,
      compareAt: row.compareAt,
    }];
  });
  const totalQuantity = selectedItems.reduce((sum, item) => sum + item.quantity, 0);
  const totalPrice = selectedItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const activeQuantity = activeRow ? (quantities[activeRow.variant.id] ?? 0) : 0;
  const activeDiscount =
    activeRow && activeRow.compareAt !== null && activeRow.compareAt > activeRow.price
      ? Math.round(((activeRow.compareAt - activeRow.price) / activeRow.compareAt) * 100)
      : null;
  const rowImage = activeRow?.media
    ? {
        id: `variant-row-${activeRow.variant.id}`,
        url: activeRow.media.url,
        type: "IMAGE" as const,
        altText: activeRow.media.altText,
        sortOrder: 0,
      }
    : null;
  const activeVariantThumbnail =
    activeRow?.media?.isVariantThumbnail ? rowImage : null;
  const summaryImage = activeVariantThumbnail ?? image ?? rowImage;
  const viewerImages = activeVariantThumbnail
    ? [activeVariantThumbnail]
    : galleryImages.length > 0
      ? galleryImages
      : summaryImage
        ? [summaryImage]
        : [];
  const restockRow =
    totalQuantity === 0 && activeRow && activeRow.available <= 0 && backInStockEnabled
      ? activeRow
      : null;

  function syncProvider(row: VariantRow, quantity: number) {
    const lineId = primaryLine.clientLineId;
    const options = [...product.options].sort(comparePositionThenId);
    for (const option of options) {
      const value = option.values.find((candidate) =>
        row.variant.optionValueIds.includes(candidate.id),
      );
      if (value) selectOption(lineId, option.id, value.id);
    }
    setQuantity(lineId, Math.max(1, quantity));
  }

  function activateRow(row: VariantRow, startIfZero: boolean) {
    if (busy) return;
    const currentQuantity = quantities[row.variant.id] ?? 0;
    const max = Math.min(99, Math.max(0, row.available));
    const nextQuantity =
      startIfZero && currentQuantity === 0 && max > 0
        ? 1
        : Math.min(currentQuantity, max);
    setSelection((current) => {
      if (singleSelection) {
        const nextQuantities: Record<string, number> = {};
        for (const candidate of rows) nextQuantities[candidate.variant.id] = 0;
        nextQuantities[row.variant.id] = nextQuantity;
        return { activeVariantId: row.variant.id, quantities: nextQuantities };
      }
      return {
        activeVariantId: row.variant.id,
        quantities: { ...current.quantities, [row.variant.id]: nextQuantity },
      };
    });
    syncProvider(row, Math.max(1, nextQuantity));
  }

  function changeRowQuantity(row: VariantRow, delta: number) {
    if (busy) return;
    const currentQuantity = quantities[row.variant.id] ?? 0;
    const max = Math.min(99, Math.max(0, row.available));
    const nextQuantity = Math.min(max, Math.max(0, currentQuantity + delta));
    setSelection((current) => {
      if (singleSelection) {
        const nextQuantities: Record<string, number> = {};
        for (const candidate of rows) nextQuantities[candidate.variant.id] = 0;
        nextQuantities[row.variant.id] = nextQuantity;
        return { activeVariantId: row.variant.id, quantities: nextQuantities };
      }
      return {
        activeVariantId: row.variant.id,
        quantities: { ...current.quantities, [row.variant.id]: nextQuantity },
      };
    });
    syncProvider(row, Math.max(1, nextQuantity));
  }

  function submitAddress() {
    if (!validateAddress({ focus: true })) return;
    setAddressOpen(false);
  }

  function handleAddToCart() {
    if (busy || selectedItems.length === 0) return;
    if (activeRow) syncProvider(activeRow, Math.max(1, activeQuantity));
    onIntent("ADD_TO_CART", selectedItems);
  }

  function handleOrderNow() {
    if (busy || selectedItems.length === 0) return;
    if (!validateAddress({ focus: false })) {
      setAddressOpen(true);
      return;
    }
    if (activeRow) syncProvider(activeRow, Math.max(1, activeQuantity));
    writeCheckoutDraft(
      {
        name: details.name.trim(),
        phone: details.phone.trim(),
        province: details.province.trim(),
        city: details.city.trim(),
        barangay: details.barangay.trim(),
        postalCode: details.postalCode.trim(),
        streetAddress: details.streetAddress.trim(),
        landmark: details.landmark.trim(),
      },
      initialDraft?.preferredDeliveryDate ?? null,
      {
        kind: "PDP_INLINE",
        productSlug: product.slug,
        productQuery: window.location.search || undefined,
        items: selectedItems.map((item) => ({
          skuId: item.skuId,
          quantity: item.quantity,
        })),
      },
      grantedCode?.trim() || initialDraft?.promoCode || null,
      notes.trim() || null,
      payment,
    );
    onIntent("ORDER_NOW", selectedItems);
  }

  return createPortal(
    <>
    <div className={styles.backdrop} onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <div ref={panel} role="dialog" aria-modal="true" aria-label={product.name} tabIndex={-1} className={styles.drawer}>
        <div className={styles.drawerTop}>
          <button
            type="button"
            className={`${styles.close} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta`}
            aria-label="Close options"
            onClick={onClose}
            disabled={busy}
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <div className={styles.drawerBody}>
          {showDeliveryDetails && (
            <>
              <p
                data-testid="drawer-need-help"
                className="mb-2.5 text-[11px] leading-snug text-ink-secondary"
              >
                <span className="font-semibold text-ink">Need help? </span>
                {messengerUrl ? (
                  <>
                    <a
                      href={messengerUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-cta hover:underline"
                    >
                      Chat on Messenger
                    </a>
                    {" · "}
                  </>
                ) : null}
                {supportEmail ? (
                  <>
                    <a href={`mailto:${supportEmail}`} className="text-cta hover:underline">
                      {supportEmail}
                    </a>
                    {" · "}
                  </>
                ) : null}
                <a href={CUSTOMER_SERVICE_PHONE_TEL} className="text-cta hover:underline">
                  {CUSTOMER_SERVICE_PHONE}
                </a>
              </p>
              <DeliveryAddressCard
                values={details}
                addressReady={addressReady}
                onOpen={() => setAddressOpen(true)}
                openButtonTestId="drawer-open-address"
                className="mb-3"
              />
            </>
          )}
          {activeRow && (
            <div className={styles.summary} data-testid="drawer-summary">
              <button
                type="button"
                className={styles.summaryThumb}
                data-testid="drawer-summary-thumb"
                aria-label={`View larger image of ${activeRow.variant.name}`}
                disabled={busy || viewerImages.length === 0}
                onClick={() => setGalleryOpen(true)}
              >
                {summaryImage ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={optimizedUploadImage(summaryImage.url, 256)}
                    alt={summaryImage.altText ?? activeRow.variant.name}
                  />
                ) : (
                  <span className={styles.thumbFallback}><ThumbPlaceholder /></span>
                )}
                {viewerImages.length > 0 && (
                  <span className={styles.summaryThumbExpand} aria-hidden="true">
                    <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.8">
                      <path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>
                )}
              </button>
              <div className={styles.summaryInfo}>
                <div className={styles.summaryPriceRow}>
                  <PriceBox
                    price={activeRow.price}
                    compareAtPrice={activeRow.compareAt}
                    size="lg"
                    showDiscountBadge={false}
                    forceSaleColor
                  />
                  {activeDiscount !== null && (
                    <span className={styles.saveBadge}>Save {activeDiscount}%</span>
                  )}
                </div>
                <div className={styles.summaryMeta}>
                  <span>500+ sold</span>
                  <span aria-hidden="true">·</span>
                  <span className={activeRow.available > 0 ? undefined : styles.outOfStock}>
                    {activeRow.available > 0
                      ? activeRow.preorder
                        ? activeRow.estimatedArrivalDate
                          ? `Pre-order · arrives ${formatEstimatedArrival(activeRow.estimatedArrivalDate)}`
                          : "Pre-order"
                        : "In stock"
                      : "Out of stock"}
                  </span>
                </div>
                <DrawerSubscribeOffer busy={busy} grantedCode={grantedCode} />
              </div>
            </div>
          )}

          {rows.length > 0 && (
            <div className={styles.optionsBlock}>
              <p className={styles.groupLabel}>Style · {rows.length} options</p>
              <div className={styles.variantList} role="group" aria-label="Style options">
                {rows.map((row) => {
                  const quantity = quantities[row.variant.id] ?? 0;
                  const selected = row.variant.id === activeRow?.variant.id;
                  const outOfStock = row.available <= 0;
                  const max = Math.min(99, Math.max(0, row.available));
                  const compareAt =
                    row.compareAt !== null && row.compareAt > row.price ? row.compareAt : null;
                  return (
                    <div
                      key={row.variant.id}
                      className={styles.variantRow}
                      data-selected={selected ? "true" : "false"}
                      data-out-of-stock={outOfStock ? "true" : "false"}
                    >
                      <button
                        type="button"
                        className={styles.variantPick}
                        aria-label={row.variant.name}
                        aria-pressed={selected}
                        disabled={busy}
                        onClick={() => activateRow(row, true)}
                      >
                        <span className={styles.variantThumb}>
                          {row.media ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={optimizedUploadImage(row.media.url, 128)}
                              alt={row.media.altText ?? row.variant.name}
                            />
                          ) : (
                            <ThumbPlaceholder />
                          )}
                        </span>
                        <span className={styles.variantInfo}>
                          <span className={styles.variantName}>{row.variant.name}</span>
                          <span className={styles.variantPrices}>
                            {compareAt !== null && (
                              <s className={styles.variantCompare}>{formatPrice(compareAt)}</s>
                            )}
                            <span className={styles.variantPrice}>{formatPrice(row.price)}</span>
                          </span>
                          {outOfStock && (
                            <span className={styles.rowStock}>Out of stock</span>
                          )}
                        </span>
                      </button>
                      <div
                        className={styles.rowStepper}
                        role="group"
                        aria-label={`Quantity for ${row.variant.name}`}
                      >
                        <button
                          type="button"
                          aria-label={`Decrease ${row.variant.name} quantity`}
                          disabled={busy || quantity <= 0}
                          onClick={() => changeRowQuantity(row, -1)}
                        >
                          −
                        </button>
                        <span
                          data-testid={`variant-qty-${row.variant.id}`}
                          className={quantity > 0 ? styles.rowQtyActive : undefined}
                        >
                          {quantity}
                        </span>
                        <button
                          type="button"
                          aria-label={`Increase ${row.variant.name} quantity`}
                          disabled={busy || outOfStock || quantity >= max}
                          onClick={() => changeRowQuantity(row, 1)}
                        >
                          +
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {notice && <p role="status" className="mt-3 text-sm text-cta">{notice}</p>}
          <div className="mt-3">
            <fieldset disabled={busy || paymentMethods.loading || paymentMethods.error !== null} className="m-0 min-w-0 border-0 p-0">
              <PaymentMethodSelector
                methods={paymentMethods.methods}
                value={payment}
                onChange={onPaymentChange}
                compact
              />
            </fieldset>
          </div>
          {showDeliveryDetails && (
            <div className="mt-2.5">
              <input
                type="text"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                aria-label="Order note"
                placeholder="Order note (optional)"
                maxLength={200}
                autoComplete="off"
                disabled={busy}
                className="h-10 w-full rounded-lg border border-border bg-card px-3 text-sm text-ink placeholder:text-ink-muted focus:border-cta focus:outline-none disabled:opacity-60"
              />
            </div>
          )}
        </div>
        <div className={styles.drawerFoot}>
          {totalQuantity > 0 && (
            <div className={styles.drawerTotal} data-testid="drawer-total">
              <span>Total · {totalQuantity} {totalQuantity === 1 ? "item" : "items"}</span>
              <strong>{formatPrice(totalPrice)}</strong>
            </div>
          )}
          <div className={styles.drawerActions}>
            {restockRow ? (
              <RestockNotifyAction
                skuId={restockRow.skuId}
                productName={product.name}
                label="Notify me when available"
                variant="primary"
                onSaved={onRestockSaved}
              />
            ) : (
              <>
                {intent !== "ORDER_NOW" && (
                  <Button
                    variant="primary"
                    disabled={busy || selectedItems.length === 0}
                    onClick={handleAddToCart}
                    data-testid="drawer-confirm"
                  >
                    {confirmLabel}
                  </Button>
                )}
                {intent !== "ADD_TO_CART" && (
                  <Button
                    disabled={busy || selectedItems.length === 0}
                    onClick={handleOrderNow}
                  >
                    ORDER NOW
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
      {galleryOpen && activeRow && viewerImages.length > 0 && (
        <PdpGalleryViewer
          images={viewerImages}
          title={`${product.name} images`}
          onClose={closeGallery}
        />
      )}
    </div>
    {addressOpen && (
      <CheckoutAddressDialog
        open={addressOpen}
        values={details}
        errors={errors}
        postalAuto={postalLookup.auto}
        postalOptions={postalLookup.options}
        locating={locating}
        locationError={locationError}
        locationNotice={locationNotice}
        onChange={(field, value) => {
          if (field !== "preferredDeliveryDate") setField(field, value);
        }}
        onProvinceChange={handleProvinceChange}
        onCityChange={handleCityChange}
        onBarangayChange={handleBarangayChange}
        onUseMyLocation={handleUseMyLocation}
        onCancel={() => setAddressOpen(false)}
        onSubmit={submitAddress}
      />
    )}
    </>,
    document.body,
  );
}
