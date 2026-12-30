"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import styles from "./StorefrontHeaderChrome.module.css";

/** Scroll distance after which product detail pages use the compact bar. */
const CONDENSE_AFTER_PX = 64;

export function StorefrontHeaderChrome({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  // The checkout gets a darker, quieter header (Lowe's-style chrome); the
  // announcement strip hides itself on the same routes.
  const onCheckout = pathname?.startsWith("/checkout") ?? false;
  const onCart = pathname === "/cart";
  // The payment return page is a focused payment screen (QR / status): no
  // header or announcement at all, on any viewport.
  const onPaymentReturn = pathname?.startsWith("/payment-return") ?? false;
  // Product detail (including landing pages that reuse the PDP layout) swaps
  // the wordmark for a short bar once the shopper starts scrolling.
  const onProductDetail =
    !onCheckout &&
    (pathname?.startsWith("/products/") || pathname?.startsWith("/lp/"));

  useEffect(() => {
    const root = ref.current;
    const header = root?.querySelector("header");
    if (!root || !header) return;
    const measure = () => {
      const height = Math.max(0, header.getBoundingClientRect().top - root.getBoundingClientRect().top);
      root.style.setProperty("--announcement-height", `${height}px`);
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(root);
    window.addEventListener("resize", measure);
    return () => { observer?.disconnect(); window.removeEventListener("resize", measure); };
  }, []);

  useEffect(() => {
    const root = ref.current;
    if (!root || !onProductDetail) return;
    const apply = () => {
      root.dataset.headerCondensed = window.scrollY > CONDENSE_AFTER_PX ? "true" : "false";
    };
    apply();
    window.addEventListener("scroll", apply, { passive: true });
    return () => {
      window.removeEventListener("scroll", apply);
      delete root.dataset.headerCondensed;
    };
  }, [onProductDetail]);

  return (
    <div
      ref={ref}
      data-checkout-header={onCheckout ? "true" : undefined}
      data-header-condensed={onProductDetail ? "false" : undefined}
      className={`${styles.chrome} sticky top-0 z-40 ${onPaymentReturn ? "hidden" : onCheckout || onCart ? "hidden lg:block" : ""}`}
    >
      {children}
    </div>
  );
}
