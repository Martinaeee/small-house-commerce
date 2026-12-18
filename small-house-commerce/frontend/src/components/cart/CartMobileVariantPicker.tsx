"use client";

import { useEffect, useRef, useState } from "react";
import type { CartItem, PaymentMethodId, Product } from "@/lib/api";
import { addToCartEvent, emitCommerceEvent, variantConfirmEvent } from "@/lib/commerce-events";
import { useCart } from "./CartContext";
import { PdpPurchaseProvider } from "@/components/product/PdpPurchaseProvider";
import {
  PdpMobileVariantDrawer,
  type DrawerSelectedItem,
} from "@/components/product/PdpMobileVariantDrawer";

export type CartMobilePickerMode = "change" | "add";

/**
 * The cart page's phone picker: the exact Add to Cart bottom sheet the PDP
 * uses, wired to the cart instead of the product page. "change" edits one
 * existing line (prefilled variant + quantity, replaceItem); "add" adds the
 * chosen variant(s) and closes straight back to the cart.
 */
export function CartMobileVariantPicker({
  product,
  mode,
  targetItem = null,
  onClose,
  onDone,
}: {
  product: Product;
  mode: CartMobilePickerMode;
  targetItem?: CartItem | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const { addItem, replaceItem } = useCart();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [payment, setPayment] = useState<PaymentMethodId>("COD");
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const initialVariantId = targetItem
    ? (product.variants.find((variant) => variant.sku?.id === targetItem.skuId)
        ?.id ?? null)
    : null;
  const initialQuantity = targetItem?.quantity ?? 1;

  async function handleIntent(_intent: "ADD_TO_CART" | "ORDER_NOW", items: DrawerSelectedItem[]) {
    if (busy || items.length === 0) return;
    setNotice(null);
    if (mode === "change" && targetItem) {
      const chosen = items[0];
      if (!chosen) return;
      setBusy(true);
      try {
        await replaceItem({
          itemId: targetItem.itemId,
          skuId: chosen.skuId,
          quantity: chosen.quantity,
        });
        emitCommerceEvent(
          variantConfirmEvent({
            productId: product.id,
            variantId: chosen.variantId,
            skuId: chosen.skuId,
            source: "CART_CHANGE",
          }),
        );
        if (aliveRef.current) onDone();
      } catch (err) {
        if (!aliveRef.current) return;
        setNotice(
          err instanceof Error && err.message.trim() !== ""
            ? err.message
            : "Sorry, we couldn't update that item. Please try again.",
        );
        setBusy(false);
      }
      return;
    }

    setBusy(true);
    try {
      for (const chosen of items) {
        await addItem(
          { skuId: chosen.skuId, quantity: chosen.quantity },
          { openDrawer: false },
        );
        emitCommerceEvent(
          variantConfirmEvent({
            productId: product.id,
            variantId: chosen.variantId,
            skuId: chosen.skuId,
            source: "QUICK_ADD",
          }),
        );
        emitCommerceEvent(
          addToCartEvent({
            productId: product.id,
            productName: product.name,
            skuId: chosen.skuId,
            quantity: chosen.quantity,
            price: chosen.price,
          }),
        );
      }
      if (aliveRef.current) onDone();
    } catch (err) {
      if (!aliveRef.current) return;
      setNotice(
        err instanceof Error && err.message.trim() !== ""
          ? err.message
          : "Sorry, we couldn't add that right now. Please try again.",
      );
      setBusy(false);
    }
  }

  return (
    <PdpPurchaseProvider
      product={product}
      initialVariantId={initialVariantId}
      initialQuantity={initialQuantity}
    >
      <PdpMobileVariantDrawer
        intent="ADD_TO_CART"
        busy={busy}
        image={product.effectiveCoverMedia}
        galleryImages={product.images}
        notice={notice}
        payment={payment}
        onPaymentChange={setPayment}
        onIntent={(intent, items) => void handleIntent(intent, items)}
        onClose={onClose}
        singleSelection={mode === "change"}
        restoreDraft={false}
        startEmpty={mode === "add"}
        confirmLabel={mode === "change" ? "UPDATE CART" : "ADD TO CART"}
      />
    </PdpPurchaseProvider>
  );
}
