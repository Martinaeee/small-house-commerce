import type { Metadata } from "next";
import { CheckoutForm } from "@/components/checkout/CheckoutForm";

export const metadata: Metadata = { title: "Secure Checkout" };

const PAYMENT_METHODS = new Set(["COD", "CARD", "GCASH", "BPI"]);

export default async function CheckoutPage({
  searchParams,
}: {
  searchParams: Promise<{
    skuId?: string;
    qty?: string;
    items?: string;
    slug?: string;
    payment?: string;
  }>;
}) {
  const { skuId, qty, items, slug, payment } = await searchParams;
  // The buy sheet's payment choice travels in the URL; anything else falls
  // back to the in-page selector.
  const preselectedPayment = payment && PAYMENT_METHODS.has(payment)
    ? (payment as "COD" | "CARD" | "GCASH" | "BPI")
    : undefined;
  return (
    <CheckoutForm
      skuId={skuId}
      qty={qty}
      itemsParam={items}
      slug={slug}
      preselectedPayment={preselectedPayment}
    />
  );
}
