"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";

const ITEMS: Array<{ href: string; label: string; icon: ReactNode }> = [
  {
    href: "/",
    label: "Home",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-5 w-5">
        <path d="M3 11l9-8 9 8" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M5 10v10h14V10" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
  {
    href: "/collections",
    label: "Categories",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-5 w-5">
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </svg>
    ),
  },
  {
    href: "/search",
    label: "Search",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-5 w-5">
        <circle cx="11" cy="11" r="7" />
        <path d="M20 20l-3.5-3.5" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    href: "/account",
    label: "Account",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-5 w-5">
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21c0-4 3.5-6 8-6s8 2 8 6" strokeLinecap="round" />
      </svg>
    ),
  },
];

export function MobileTabBar() {
  const pathname = usePathname();
  const clearance = useRef<HTMLDivElement>(null);
  const navigation = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = navigation.current;
    const spacer = clearance.current;
    // Publishes the bar's height so floating surfaces (the toast) can sit
    // above it instead of covering the navigation.
    const publishOffset = () => {
      if (!nav) {
        document.documentElement.style.removeProperty("--mobile-tab-bar-offset");
        return;
      }
      document.documentElement.style.setProperty(
        "--mobile-tab-bar-offset",
        `${nav.offsetHeight}px`,
      );
    };
    if (pathname !== "/") {
      spacer?.style.removeProperty("height");
    }
    if (!nav || !spacer) {
      publishOffset();
      return;
    }
    const update = () => {
      spacer.style.height = `${nav.offsetHeight}px`;
      publishOffset();
    };
    const resize = new ResizeObserver(update);
    resize.observe(nav);
    update();
    return () => {
      resize.disconnect();
      document.documentElement.style.removeProperty("--mobile-tab-bar-offset");
    };
  }, [pathname]);

  // PDP (/products/*) and LP pages (/lp/*) render PdpClient's own sticky
  // add-to-cart bar; cart/checkout/payment-return are focused flows. Hidden
  // routes render nothing, so they keep no dead clearance space.
  const hidden =
    pathname.startsWith("/products/") ||
    pathname.startsWith("/lp/") ||
    pathname === "/cart" ||
    pathname === "/checkout" ||
    pathname.startsWith("/payment-return");
  if (hidden) return null;

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href);

  return (
    <>
      {/* In-flow footer clearance: last element of the body flex column, so
          the footer copyright strip can scroll above the fixed bar. Collapses
          to zero height at md+ where the bar is hidden. */}
      <div ref={clearance} data-homepage-bottom-clearance={pathname === "/" ? "" : undefined} aria-hidden="true" className="h-[calc(4rem+env(safe-area-inset-bottom))] md:hidden" />
      <nav
        ref={navigation}
        data-homepage-bottom-chrome
        aria-label="Primary"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <ul className="grid grid-cols-4">
          {ITEMS.map((item) => (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={isActive(item.href) ? "page" : undefined}
                className={`flex flex-col items-center gap-0.5 py-2 text-[11px] ${
                  isActive(item.href) ? "text-cta" : "text-ink-secondary"
                }`}
              >
                {item.icon}
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </>
  );
}
