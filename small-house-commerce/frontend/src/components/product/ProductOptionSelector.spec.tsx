import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Product, ProductMediaSet } from "@/lib/api";
import { clearProductMediaCacheForTests } from "@/lib/product-media";
import { recordProductView } from "@/lib/recently-viewed";
import { installDesktopViewport } from "@/test/desktop-viewport";
import { PdpPurchaseProvider, usePdpPurchase } from "./PdpPurchaseProvider";
import { ProductOptionSelector } from "./ProductOptionSelector";
import { PdpClient } from "./PdpClient";
import { clearCheckoutDraft, readCheckoutDraft } from "@/lib/checkoutDraft";
import {
  grantNewsletterCode,
  onNewsletterOfferRequest,
} from "@/components/newsletter/newsletterOfferChannel";

/**
 * Minimal Next navigation stand-in. Like Next's shallow History integration,
 * useSearchParams is an external store that updates after native
 * pushState/replaceState and after browser Back/Forward (popstate).
 */
const navigation = vi.hoisted(() => {
  let snapshot = new URLSearchParams();
  const subscribers = new Set<() => void>();
  const notify = () => {
    subscribers.forEach((subscriber) => subscriber());
  };
  return {
    push: vi.fn(),
    replace: vi.fn(),
    get search(): URLSearchParams {
      return snapshot;
    },
    set search(next: URLSearchParams) {
      snapshot = next;
      notify();
    },
    syncFromLocation() {
      snapshot = new URLSearchParams(window.location.search);
      notify();
    },
    subscribe(subscriber: () => void): () => void {
      subscribers.add(subscriber);
      return () => subscribers.delete(subscriber);
    },
  };
});
const cart = vi.hoisted(() => ({ addItem: vi.fn(), openPicker: vi.fn() }));
const tracking = vi.hoisted(() => ({ track: vi.fn(), trackCustom: vi.fn() }));

vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useRouter: () => ({ push: navigation.push, replace: navigation.replace }),
    useSearchParams: () =>
      useSyncExternalStore(navigation.subscribe, () => navigation.search),
  };
});
vi.mock("@/components/cart/CartContext", () => ({
  useCart: () => ({ addItem: cart.addItem, openPicker: cart.openPicker }),
}));
vi.mock("@/components/site/SiteSettingsProvider", () => ({
  useSiteSettings: () => ({
    supportEmail: "help@example.com",
    supportHours: "Daily",
    backInStockEnabled: true,
    newsletterOfferAvailable: true,
    newsletterOfferTitle: "Subscribe and get ₱99 off your first order",
  }),
}));
vi.mock("@/lib/tracking", () => ({
  currentMarketingCredential: vi.fn(() => null),
  track: tracking.track,
  trackCustom: tracking.trackCustom,
}));
vi.mock("@/lib/recently-viewed", () => ({ recordProductView: vi.fn() }));
// The online drawer order mounts the real confirmation runner in a full-screen
// overlay; its own behaviour is covered by CheckoutConfirmView specs.
vi.mock("@/components/checkout/CheckoutConfirmView", () => ({
  CheckoutConfirmView: ({ autoPlace }: { autoPlace?: boolean }) => (
    <div
      data-testid="confirm-overlay-stub"
      data-autoplace={String(Boolean(autoPlace))}
    />
  ),
}));

const sharedMedia: ProductMediaSet = {
  resolvedScope: "SHARED",
  media: [
    {
      id: "shared-1",
      url: "/shared.jpg",
      type: "IMAGE",
      altText: "Shared chair",
      sortOrder: 0,
    },
  ],
  catalogGraphVersion: 7,
};
const blueMedia: ProductMediaSet = {
  resolvedScope: "VARIANT",
  scopeId: "blue-large",
  media: [
    {
      id: "blue-1",
      url: "/blue-1.jpg",
      type: "IMAGE",
      altText: "Blue chair one",
      sortOrder: 0,
    },
    {
      id: "blue-2",
      url: "/blue-2.jpg",
      type: "IMAGE",
      altText: "Blue chair two",
      sortOrder: 1,
    },
  ],
  catalogGraphVersion: 7,
};
const redMedia: ProductMediaSet = {
  resolvedScope: "VARIANT",
  scopeId: "red-small",
  media: [
    {
      id: "red-1",
      url: "/red.jpg",
      type: "IMAGE",
      altText: "Red chair",
      sortOrder: 0,
    },
  ],
  catalogGraphVersion: 7,
};

const product: Product = {
  id: "product-1",
  name: "Chair",
  slug: "chair",
  description: null,
  tagline: null,
  categoryId: "category-1",
  ratingAverage: null,
  reviewCount: 0,
  room: null,
  internalRole: null,
  solutions: [],
  width: null,
  height: null,
  depth: null,
  foldedWidth: null,
  foldedHeight: null,
  foldedDepth: null,
  materials: null,
  features: null,
  catalogGraphVersion: 7,
  options: [
    {
      id: "color",
      kind: "COLOR",
      name: "Color",
      position: 0,
      presentation: "SWATCH",
      isMediaDriver: true,
      values: [
        {
          id: "red",
          label: "Red",
          position: 0,
          swatchHex: "#ff0000",
          thumbnailUrl: "/red-thumb.jpg",
          thumbnailAlt: "Red fabric",
        },
        {
          id: "blue",
          label: "Blue",
          position: 1,
          swatchHex: "#0000ff",
          thumbnailUrl: "/blue-thumb.jpg",
          thumbnailAlt: "Blue fabric",
        },
      ],
    },
    {
      id: "size",
      kind: "SIZE",
      name: "Size",
      position: 1,
      presentation: "TEXT",
      isMediaDriver: false,
      values: [
        {
          id: "small",
          label: "Small",
          position: 0,
          swatchHex: null,
          thumbnailUrl: null,
          thumbnailAlt: null,
        },
        {
          id: "large",
          label: "Large",
          position: 1,
          swatchHex: null,
          thumbnailUrl: null,
          thumbnailAlt: null,
        },
      ],
    },
  ],
  variants: [
    {
      id: "red-small",
      name: "Red / Small",
      position: 0,
      combinationKey: "color:red|size:small",
      optionValueIds: ["red", "small"],
      sku: {
        id: "sku-red-small",
        skuCode: "RED-SMALL",
        status: "ACTIVE",
        price: 100,
        compareAtPrice: 130,
        availableInventory: 4,
      },
    },
    {
      id: "red-large",
      name: "Red / Large",
      position: 1,
      combinationKey: "color:red|size:large",
      optionValueIds: ["red", "large"],
      sku: {
        id: "sku-red-large",
        skuCode: "RED-LARGE",
        status: "ACTIVE",
        price: 110,
        compareAtPrice: null,
        availableInventory: 0,
      },
    },
    {
      id: "blue-large",
      name: "Blue / Large",
      position: 2,
      combinationKey: "color:blue|size:large",
      optionValueIds: ["blue", "large"],
      sku: {
        id: "sku-blue-large",
        skuCode: "BLUE-LARGE",
        status: "ACTIVE",
        price: 120,
        compareAtPrice: null,
        availableInventory: 2,
      },
    },
    {
      id: "blue-small-disabled",
      name: "Blue / Small",
      position: 3,
      combinationKey: "color:blue|size:small",
      optionValueIds: ["blue", "small"],
      sku: {
        id: "sku-blue-small",
        skuCode: "BLUE-SMALL",
        status: "DISABLED",
        price: 90,
        compareAtPrice: null,
        availableInventory: 8,
      },
    },
  ],
  defaultDisplayVariantId: "red-small",
  effectiveCoverMedia: sharedMedia.media[0],
  images: sharedMedia.media,
  initialMediaSet: sharedMedia,
  availableMediaScopes: {
    optionValueIds: [],
    variantIds: ["red-small", "blue-large"],
  },
  detailBlocks: [],
};

const delivery = { metro: "2–3 days", provincial: "4–7 days" };

/** A SIZE option whose values carry real thumbnails and SKU measurements. */
function sizeCardProduct(): Product {
  const item = structuredClone(product);
  const size = item.options.find((option) => option.id === "size")!;
  size.presentation = "IMAGE";
  size.values = [
    {
      ...size.values[0],
      label: "Standard · 93 cm",
      thumbnailUrl: "/standard.jpg",
      thumbnailAlt: "Standard cabinet",
    },
    {
      ...size.values[1],
      label: "Tall · 121.5 cm",
      thumbnailUrl: "/tall.jpg",
      thumbnailAlt: "Tall cabinet",
    },
  ];
  for (const variant of item.variants) {
    if (!variant.sku) continue;
    variant.sku.productWidth = 24;
    variant.sku.productDepth = 28;
    variant.sku.productHeight = variant.optionValueIds.includes("large")
      ? 121.5
      : 93;
  }
  return item;
}

/** A single-size product (colors only) where the hero dimension line applies. */
function singleSizeSelectionProduct(): Product {
  const item = structuredClone(product);
  item.options = item.options.filter((option) => option.id !== "size");
  const red = item.variants.find((variant) => variant.id === "red-small")!;
  const blue = item.variants.find((variant) => variant.id === "blue-large")!;
  item.variants = [
    {
      ...red,
      id: "red",
      name: "Red",
      optionValueIds: ["red"],
      combinationKey: "color:red",
      sku: { ...red.sku! },
    },
    {
      ...blue,
      id: "blue",
      name: "Blue",
      optionValueIds: ["blue"],
      combinationKey: "color:blue",
      sku: { ...blue.sku!, status: "ACTIVE" },
    },
  ];
  item.defaultDisplayVariantId = "red";
  return item;
}

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function installMediaFetch() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("variantId=blue-large")) return jsonResponse(blueMedia);
    if (url.includes("variantId=red-small")) return jsonResponse(redMedia);
    if (url.includes("/psgc/barangays")) {
      return jsonResponse({ city: "Caloocan", barangays: [] });
    }
    if (url.includes("/storefront/payments/methods")) {
      return jsonResponse({
        codEnabled: true,
        revision: 1,
        methods: [
          { id: "COD", enabled: true },
          { id: "GCASH", enabled: true },
          { id: "CARD", enabled: false },
          { id: "BPI", enabled: false },
        ],
      });
    }
    throw new Error(`Unexpected request: ${url}`);
  });
}

function renderPdp({
  item = product,
  variantId = null,
  path = "/products/chair",
  purchaseOnly = false,
  preview = false,
  hideSellingPoints = false,
}: {
  item?: Product;
  variantId?: string | null;
  path?: string;
  purchaseOnly?: boolean;
  preview?: boolean;
  hideSellingPoints?: boolean;
} = {}) {
  return render(
    <PdpPurchaseProvider product={item} initialVariantId={variantId}>
      <PdpClient
        product={item}
        category={null}
        delivery={delivery}
        productPath={path}
        purchaseOnly={purchaseOnly}
        preview={preview}
        hideSellingPoints={hideSellingPoints}
      />
    </PdpPurchaseProvider>,
  );
}

async function fillDrawerDeliveryDetails(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
) {
  if (!screen.queryByRole("dialog", { name: "New Address" })) {
    await user.click(within(dialog).getByTestId("drawer-open-address"));
  }
  const addressDialog = await screen.findByRole("dialog", { name: "New Address" });
  await user.type(
    within(addressDialog).getByRole("textbox", { name: /Full Name/i }),
    "Ana Santos",
  );
  await user.type(
    within(addressDialog).getByRole("textbox", { name: /Phone Number/i }),
    "09171234567",
  );
  await user.click(within(addressDialog).getByTestId("checkout-region-trigger"));
  await user.click(
    within(within(addressDialog).getByRole("listbox")).getAllByRole("button")[0],
  );
  await user.click(
    within(within(addressDialog).getByRole("listbox")).getAllByRole("button")[0],
  );
  await user.click(within(addressDialog).getByTestId("checkout-region-trigger"));
  await user.type(
    within(addressDialog).getByRole("textbox", { name: /Street Name/i }),
    "123 Mabini St",
  );
  await user.click(within(addressDialog).getByTestId("checkout-address-submit"));
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "New Address" })).not.toBeInTheDocument(),
  );
  await user.type(
    within(dialog).getByRole("textbox", { name: "Order note" }),
    "Call before delivery",
  );
}

function installStickyObserver() {
  let callback: IntersectionObserverCallback | null = null;

  class MockIntersectionObserver {
    constructor(next: IntersectionObserverCallback) {
      callback = next;
    }

    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
    takeRecords = vi.fn(() => []);
    root = null;
    rootMargin = "0px";
    thresholds = [0];
  }

  vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);

  return {
    leave() {
      if (!callback) throw new Error("Sticky observer was not created");
      act(() => {
        callback?.(
          [{ isIntersecting: false, intersectionRatio: 0 } as IntersectionObserverEntry],
          {} as IntersectionObserver,
        );
      });
    },
  };
}

function installGalleryObserver() {
  const callbacks: IntersectionObserverCallback[] = [];
  vi.stubGlobal("IntersectionObserver", class {
    root = null;
    rootMargin = "";
    thresholds = [0];
    constructor(private callback: IntersectionObserverCallback) {}
    observe(target: Element) {
      if (target.hasAttribute("data-pdp-gallery")) callbacks.push(this.callback);
    }
    unobserve() {}
    disconnect() {}
    takeRecords() { return []; }
  });
  return {
    leave() {
      act(() => callbacks.forEach(callback => callback(
        [{ isIntersecting: false, intersectionRatio: 0 } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      )));
    },
  };
}

let popStateSync: (() => void) | null = null;

beforeEach(() => {
  installDesktopViewport();
  window.sessionStorage.clear();
  window.localStorage.clear();
  clearCheckoutDraft();
  clearProductMediaCacheForTests();
  navigation.push.mockReset();
  navigation.replace.mockReset();
  cart.addItem.mockReset().mockResolvedValue(undefined);
  cart.openPicker.mockReset();
  tracking.track.mockReset();
  tracking.trackCustom.mockReset();
  vi.restoreAllMocks();

  // Mirror Next: the search-param store updates after native history mutations.
  vi.spyOn(window.history, "pushState").mockImplementation(
    function pushState(
      this: History,
      ...args: Parameters<History["pushState"]>
    ) {
      History.prototype.pushState.apply(this, args);
      navigation.syncFromLocation();
    },
  );
  vi.spyOn(window.history, "replaceState").mockImplementation(
    function replaceState(
      this: History,
      ...args: Parameters<History["replaceState"]>
    ) {
      History.prototype.replaceState.apply(this, args);
      navigation.syncFromLocation();
    },
  );
  popStateSync = () => navigation.syncFromLocation();
  window.addEventListener("popstate", popStateSync);

  navigation.search = new URLSearchParams();
  window.history.replaceState({}, "", "/products/chair");
});

afterEach(() => {
  if (popStateSync) window.removeEventListener("popstate", popStateSync);
  popStateSync = null;
  vi.unstubAllGlobals();
});

function expectDocumentOrder(nodes: readonly HTMLElement[]): void {
  for (let index = 0; index < nodes.length - 1; index += 1) {
    expect(
      nodes[index]!.compareDocumentPosition(nodes[index + 1]!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  }
}

describe("isolated landing purchase presentation", () => {
  it("keeps an unavailable campaign target in the URL and requires an explicit alternative before adding", async () => {
    const single = { ...product, variants: [product.variants[2]], defaultDisplayVariantId: product.variants[2].id, availableMediaScopes: { optionValueIds: [], variantIds: [] } };
    window.history.replaceState({}, "", "/lp/campaign?cl=paid-link&variant=deleted-variant");
    const user = userEvent.setup();
    renderPdp({ item: single, variantId: "deleted-variant", path: "/lp/campaign", purchaseOnly: true });
    expect(new URLSearchParams(window.location.search).get("variant")).toBe("deleted-variant");
    await user.click(screen.getByTestId("add-to-cart"));
    expect(cart.addItem).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Confirm your options" })).toBeInTheDocument();
  });

  it("lets the shopper select and confirm the remaining campaign alternative instead of getting stuck in an empty dialog", async () => {
    const single = { ...product, variants: [product.variants[2]], defaultDisplayVariantId: product.variants[2].id, availableMediaScopes: { optionValueIds: [], variantIds: [] } };
    window.history.replaceState({}, "", "/lp/campaign?variant=deleted-variant");
    const user = userEvent.setup();
    renderPdp({ item: single, variantId: "deleted-variant", path: "/lp/campaign", purchaseOnly: true });
    await user.click(screen.getByTestId("add-to-cart"));
    const dialog = within(screen.getByRole("dialog", { name: "Confirm your options" }));
    expect(dialog.getByRole("button", { name: "Confirm" })).toBeDisabled();
    await user.click(dialog.getByRole("button", { name: "Blue" }));
    await user.click(dialog.getByRole("button", { name: "Large" }));
    expect(dialog.getByRole("button", { name: "Confirm" })).toBeEnabled();
    expect(cart.addItem).not.toHaveBeenCalled();
    await user.click(dialog.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(cart.addItem).toHaveBeenCalledWith({ skuId: single.variants[0].sku!.id, quantity: 1 }));
    expect(cart.addItem).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog", { name: "Confirm your options" })).not.toBeInTheDocument();
  });

  it("keeps an unavailable target unconfirmed when browser history returns to its campaign URL", async () => {
    const single = { ...product, variants: [product.variants[2]], defaultDisplayVariantId: product.variants[2].id, availableMediaScopes: { optionValueIds: [], variantIds: [] } };
    window.history.replaceState({}, "", "/lp/campaign");
    const user = userEvent.setup();
    renderPdp({ item: single, path: "/lp/campaign", purchaseOnly: true });
    act(() => {
      History.prototype.pushState.call(window.history, {}, "", "/lp/campaign?variant=deleted-variant");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(new URLSearchParams(window.location.search).get("variant")).toBe("deleted-variant");
    await user.click(screen.getByTestId("add-to-cart"));
    expect(cart.addItem).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Confirm your options" })).toBeInTheDocument();
  });

  it("reuses live purchase controls without repeating the marketing hero or gallery", () => {
    renderPdp({ purchaseOnly: true });
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Chair" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open image gallery" })).not.toBeInTheDocument();
    expect(screen.getByTestId("pdp-purchase")).toHaveTextContent("₱100");
    expect(screen.getByTestId("add-to-cart")).toBeEnabled();
  });

  it("makes private preview non-transactional and suppresses product tracking", () => {
    vi.mocked(recordProductView).mockClear();
    renderPdp({ purchaseOnly: true, preview: true });
    expect(screen.getByTestId("add-to-cart")).toBeDisabled();
    expect(screen.getByTestId("order-now")).toBeDisabled();
    expect(recordProductView).not.toHaveBeenCalled();
    expect(tracking.track).not.toHaveBeenCalled();
    expect(tracking.trackCustom).not.toHaveBeenCalled();
  });

  it("lets preview select a real option without emitting marketing events", async () => {
    const user = userEvent.setup();
    renderPdp({ purchaseOnly: true, preview: true });
    await user.click(within(screen.getByRole("group", { name: "Color" })).getByRole("button", { name: "Blue" }));
    expect(within(screen.getByRole("group", { name: "Color" })).getByRole("button", { name: "Blue" })).toHaveAttribute("aria-pressed", "true");
    expect(tracking.trackCustom).not.toHaveBeenCalled();
    expect(cart.addItem).not.toHaveBeenCalled();
  });

  it("does not mount a live restock trigger in private preview", () => {
    const outOfStock: Product = { ...product, variants: product.variants.map(variant => variant.id === "red-large" ? { ...variant, sku: variant.sku ? { ...variant.sku, availableInventory: 0 } : null } : variant) };
    renderPdp({ item: outOfStock, variantId: "red-large", preview: true });
    expect(screen.queryByRole("button", { name: "Notify me when back in stock" })).toBeNull();
  });
});

describe("PDP conversion hero", () => {
  it.each([
    ["INHERIT", false, true], ["INHERIT", true, false],
    ["SHOW", true, true], ["HIDE", false, false],
  ] as const)("resolves %s selling points against the site switch %s", (visibility, hidden, visible) => {
    renderPdp({ item: { ...product, solutions: ["FOLDABLE"], sellingPointsVisibility: visibility }, hideSellingPoints: hidden });
    expect(Boolean(screen.queryByRole("list", { name: "Selling points" }))).toBe(visible);
  });

  it("shows the authored banner above the title as plain text", () => {
    renderPdp({ item: { ...product, pdpBannerEnabled: true, pdpBannerText: "<b>Weekend offer</b>",
      pdpBannerBackground: "#123456", pdpBannerTextColor: "#ffffff" } });
    const banner = screen.getByTestId("pdp-banner");
    expect(banner).toHaveTextContent("<b>Weekend offer</b>");
    expect(banner.querySelector("b")).toBeNull();
    expect(banner).toHaveStyle({ backgroundColor: "#123456", color: "#ffffff" });
    expect(banner).toHaveClass("text-base");
    expect(banner).not.toHaveClass("text-sm");
    expect(banner.compareDocumentPosition(screen.getByRole("heading", { level: 1 })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("frames the whole purchase column only while a banner is live", () => {
    const { unmount } = render(
      <PdpPurchaseProvider product={product} initialVariantId="red-small">
        <PdpClient product={{ ...product, pdpBannerEnabled: true, pdpBannerText: "Weekend offer" }} category={null} delivery={delivery} />
      </PdpPurchaseProvider>,
    );
    const hero = screen.getByTestId("pdp-purchase");
    expect(hero).toHaveAttribute("data-framed", "true");
    expect(hero.className).toMatch(/\brounded-xl\b/);
    expect(hero.className).toMatch(/\bborder\b/);
    // Below the desktop breakpoint the campaign card bleeds to the screen
    // edges so the banner strip spans the full phone width.
    expect(hero.className).toMatch(/\bmax-lg:-mx-4\b/);
    expect(hero.className).toMatch(/\bsm:max-lg:-mx-6\b/);
    expect(hero.className).toMatch(/\bmax-lg:rounded-none\b/);
    // A live campaign prices the discounted SKU in the sale red.
    expect(within(hero).getByTestId("price")).toHaveClass("text-sale");
    // The banner is the card's first child, the buy content the padded body.
    expect(hero.firstElementChild).toBe(screen.getByTestId("pdp-banner"));
    expect(within(hero).getByRole("button", { name: /ADD TO CART/i })).toBeVisible();
    unmount();

    renderPdp({ variantId: "red-small" });
    const plainHero = screen.getByTestId("pdp-purchase");
    expect(plainHero).not.toHaveAttribute("data-framed");
    // The product page prices the current price in the sale red whether or
    // not a campaign frames the card; the banner only changes the framing.
    expect(within(plainHero).getByTestId("price")).toHaveClass("text-sale");
  });

  it("falls back to the campaign red when the banner has no colour", () => {
    renderPdp({ item: { ...product, pdpBannerEnabled: true, pdpBannerText: "Weekend offer" } });
    expect(screen.getByTestId("pdp-banner")).toHaveStyle({ backgroundColor: "var(--color-sale)" });
  });

  it.each([false, true])("does not show a savings amount in the purchase-only mode %s", (purchaseOnly) => {
    renderPdp({ variantId: "red-small", purchaseOnly });
    expect(screen.queryByText(/^Save ₱/)).not.toBeInTheDocument();
    expect(screen.getByTestId("pdp-purchase")).toHaveTextContent("23% OFF");
  });

  it("keeps the complete product name with its review summary and all price facts in one group", () => {
    const name = "A long narrow cabinet with adjustable shelves and clear doors for small homes";
    renderPdp({ item: { ...product, name, ratingAverage: 4.8, reviewCount: 12, availableMediaScopes: { optionValueIds: [], variantIds: [] } }, variantId: "red-small" });
    const hero = screen.getByTestId("pdp-purchase");
    const title = within(hero).getByRole("heading", { level: 1, name });
    expect(title).toHaveTextContent(name);
    expect(title).not.toHaveClass("truncate");
    expect(title.parentElement).toContainElement(within(hero).getByRole("link", { name: /12 reviews/ }));
    const priceGroup = within(hero).getByTestId("price").parentElement!;
    expect(within(hero).queryByText(/^Save ₱/)).not.toBeInTheDocument();
    expect(priceGroup).toContainElement(within(hero).getByText("23% OFF"));
    expect(within(hero).getByTestId("pdp-delivery")).toHaveAttribute("id", "pdp-delivery");
  });

  it.each([
    { materials: "Solid oak", weight: null, expected: "Solid oak" },
    { materials: null, weight: 2.4, expected: "2.4 kg · Net weight" },
  ])("opens the full guide without a dimensions summary for $expected", async ({ materials, weight, expected }) => {
    const item = structuredClone(product);
    item.materials = materials;
    item.variants.forEach((row) => Object.assign(row.sku!, {
      productWidth: null, productDepth: null, productHeight: null,
      productWeight: weight, packageWeight: null,
    }));
    const user = userEvent.setup();
    renderPdp({ item, variantId: "red-small" });
    expect(screen.queryByTestId("pdp-dimensions-line")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Size guide" }));
    const dialog = screen.getByRole("dialog", { name: "Product details" });
    expect(within(dialog).getByText(expected, { exact: true })).toBeVisible();
    expect(within(dialog).queryByText("Dimensions", { exact: true })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Close product details" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(cart.addItem).not.toHaveBeenCalled();
  });

  it("does not offer an empty guide when no public specification fact exists", () => {
    const item = { ...product, options: [], variants: [{ ...product.variants[0], name: "Default", optionValueIds: [] }] };
    renderPdp({ item, variantId: "red-small" });
    expect(screen.queryByRole("button", { name: "Size guide" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("pdp-dimensions-line")).not.toBeInTheDocument();
  });

  it("uses the Bundle dimension summary and matching component size guide without multiplying quantities", async () => {
    const user = userEvent.setup();
    const item = singleSizeSelectionProduct();
    Object.assign(item, { width: 999, depth: 999, height: 999 });
    Object.assign(item.variants.find(row => row.id === "red")!.sku!, { specificationSource: "BUNDLE_COMPONENTS", productWidth: 999, bundleComponents: [{
      productName: "Chair", variantName: "Oak", quantity: 4, width: 45, depth: 50, height: 80,
      foldedWidth: null, foldedDepth: null, foldedHeight: null, productWeight: 4, materials: "Wood",
    }] });
    renderPdp({ item, variantId: "red" });
    const summary = screen.getByTestId("pdp-dimensions-line");
    expect(summary).toHaveTextContent("Component dimensions:");
    expect(summary).toHaveTextContent("Chair × 4");
    expect(summary).toHaveTextContent("45W × 80H × 50D cm");
    expect(summary).not.toHaveTextContent("999");
    await user.click(screen.getByRole("button", { name: "Size guide" }));
    const guide = within(screen.getByRole("dialog", { name: "Product details" }));
    const sizeTable = guide.getAllByRole("table")[0];
    const bundleRow = [...sizeTable.querySelectorAll("tbody tr")].find((row) =>
      row.textContent?.includes("Chair / Oak × 4"),
    )!;
    expect(bundleRow).toHaveTextContent("45W × 80H × 50D cm");
    expect(bundleRow).not.toHaveTextContent("393.3");
    expect(guide.queryByText("180 cm")).not.toBeInTheDocument();
  });

  it.each([{ components: [] }, { components: [{ productName: "Chair", variantName: "Oak", quantity: 4, width: null, depth: null, height: null,
    foldedWidth: null, foldedDepth: null, foldedHeight: null, productWeight: null, materials: "Wood" }] }])("keeps the full guide accessible without borrowing a Bundle parent's measurements %j", async ({ components }) => {
    const item = structuredClone(product);
    Object.assign(item, { width: 999, depth: 999, height: 999 });
    Object.assign(item.variants.find(row => row.id === "red-small")!.sku!, { specificationSource: "BUNDLE_COMPONENTS", bundleComponents: components });
    const user = userEvent.setup();
    renderPdp({ item, variantId: "red-small" });
    expect(screen.queryByTestId("pdp-dimensions-line")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Size guide" }));
    const guide = within(screen.getByRole("dialog", { name: "Product details" }));
    const selected = guide.getAllByRole("table")[0].querySelector('tr[data-selection="selected"]');
    expect(selected).toHaveTextContent("Not provided");
    expect(selected).not.toHaveTextContent("393.3");
    if (components.length) {
      await user.click(guide.getByText("Details"));
      expect([...screen.getByRole("dialog").querySelectorAll('[data-field="materials"]')].some(cell => cell.textContent?.includes("Wood"))).toBe(true);
    }
  });
  it("switches the hero dimensions with the displayed single-size SKU and preserves zero overrides", async () => {
    const user = userEvent.setup();
    const item = singleSizeSelectionProduct();
    Object.assign(item, { width: 100, depth: 50, height: 70 });
    Object.assign(item.variants.find(row => row.id === "red")!.sku!, { productWidth: 120, productDepth: 60, productHeight: 75 });
    Object.assign(item.variants.find(row => row.id === "blue")!.sku!, { productWidth: 0, productDepth: null, productHeight: 95 });
    renderPdp({ item, variantId: "red" });
    const hero = screen.getByTestId("pdp-purchase");
    expect(within(hero).getByTestId("pdp-dimensions-line").textContent).toBe("Dimensions: 120W × 75H × 60D cm");
    await user.click(within(within(hero).getByRole("group", { name: "Color" })).getByRole("button", { name: "Blue" }));
    expect(within(hero).getByTestId("pdp-dimensions-line").textContent).toBe("Dimensions: 0W × 95H × 50D cm");
  });

  it("shows the selected SKU dimensions in the size guide without changing folded values", async () => {
    const user = userEvent.setup();
    const item = structuredClone(product);
    Object.assign(item, { width: 100, depth: 50, height: 70, foldedWidth: 90, foldedDepth: 40, foldedHeight: 10 });
    Object.assign(item.variants.find(row => row.id === "red-small")!.sku!, { productWidth: 120, productDepth: 60, productHeight: 75 });
    renderPdp({ item, variantId: "red-small" });
    await user.click(screen.getByRole("button", { name: "Size guide" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getAllByRole("table")[0]).toHaveTextContent("120W × 75H × 60D cm");
    const folded = dialog.querySelector('[data-block="folded"]')!;
    expect(
      [...folded.querySelectorAll("dt, dd")].map((node) => node.textContent?.trim()),
    ).toEqual(["Width", "90 cm", "Folded height", "10 cm", "Folded depth", "40 cm"]);
  });

  it("hides the hero dimension line for products with multiple sizes", async () => {
    const user = userEvent.setup();
    const item = structuredClone(product);
    Object.assign(item.variants.find(row => row.id === "red-small")!.sku!, { productWidth: 94, productDepth: 43, productHeight: 93 });
    Object.assign(item.variants.find(row => row.id === "red-large")!.sku!, { productWidth: 141, productDepth: 60, productHeight: 120 });
    renderPdp({ item });
    expect(screen.queryByTestId("pdp-dimensions-line")).not.toBeInTheDocument();
    const hero = screen.getByTestId("pdp-purchase");
    await user.click(within(within(hero).getByRole("group", { name: "Size" })).getByRole("button", { name: "Large" }));
    expect(screen.queryByTestId("pdp-dimensions-line")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Size guide" })).toBeEnabled();
  });

  it("shows a configuration prompt until a single-size product's variant resolves", async () => {
    const user = userEvent.setup();
    const item = singleSizeSelectionProduct();
    Object.assign(item.variants.find(row => row.id === "red")!.sku!, { productWidth: 94, productDepth: 43, productHeight: 93 });
    Object.assign(item.variants.find(row => row.id === "blue")!.sku!, { productWidth: 141, productDepth: 60, productHeight: 120 });
    renderPdp({ item });
    expect(screen.getByTestId("pdp-dimensions-line")).toHaveTextContent("Select a configuration");
    const hero = screen.getByTestId("pdp-purchase");
    await user.click(within(within(hero).getByRole("group", { name: "Color" })).getByRole("button", { name: "Blue" }));
    expect(screen.getByTestId("pdp-dimensions-line")).toHaveTextContent("Dimensions: 141W × 120H × 60D cm");
    expect(screen.getByTestId("pdp-dimensions-line")).not.toHaveTextContent("37W");
    expect(screen.getByRole("button", { name: "Size guide" })).toBeEnabled();
  });

  it("shows a SKU-only zero dimension summary even without parent dimensions for one size", () => {
    const item = singleSizeSelectionProduct();
    Object.assign(item.variants.find(row => row.id === "red")!.sku!, { productWidth: 0, productDepth: null, productHeight: null });
    renderPdp({ item, variantId: "red" });
    expect(screen.getByTestId("pdp-dimensions-line").textContent).toBe("Dimensions: 0W cm · H, D not provided");
  });

  it("orders real product facts, purchase actions, then truthful service assurances", () => {
    const item: Product = {
      ...singleSizeSelectionProduct(),
      tagline: "A compact chair for flexible homes.",
      ratingAverage: 4.8,
      reviewCount: 12,
      solutions: ["FOLDABLE", "MOBILE"],
      width: 120,
      height: 74,
      depth: 60,
      foldedWidth: 120,
      foldedHeight: 8,
      foldedDepth: 60,
      availableMediaScopes: {
        optionValueIds: [],
        variantIds: [],
      },
    };

    renderPdp({ item, variantId: "red" });

    const hero = screen.getByTestId("pdp-purchase");
    const title = within(hero).getByRole("heading", { name: "Chair" });
    const tagline = within(hero).getByText(
      "A compact chair for flexible homes.",
    );
    const sellingPoints = within(hero).getByRole("list", {
      name: "Selling points",
    });
    const reviews = within(hero).getByRole("link", { name: /12 reviews/i });
    const price = within(hero).getByText("₱100.00");
    const options = within(hero).getByRole("group", { name: "Color" });
    const dimensions = within(hero).getByTestId("pdp-dimensions-summary");
    const assurances = within(hero).getByTestId("pdp-delivery");
    const buyRow = within(hero).getByTestId("pdp-buy-row");
    const orderNow = within(hero).getByTestId("order-now");
    const addToCart = within(hero).getByTestId("add-to-cart");

    expectDocumentOrder([
      title,
      tagline,
      reviews,
      sellingPoints,
      price,
      options,
      dimensions,
      buyRow,
      assurances,
    ]);

    // Selling points are the real solution tags, each with its own line icon.
    const pills = within(sellingPoints).getAllByRole("listitem");
    expect(pills).toHaveLength(2);
    expect(pills[0]).toHaveTextContent("Foldable");
    expect(pills[1]).toHaveTextContent("Easy to Move");
    pills.forEach((pill) => expect(pill.querySelector("svg")).not.toBeNull());
    expect(sellingPoints.textContent ?? "").not.toMatch(/\p{Extended_Pictographic}/u);

    // One compact dimension line, while the size guide sits beside the
    // first option instead of inside the dimensions row.
    expect(within(hero).getByTestId("pdp-dimensions-line")).toHaveTextContent(
      "Dimensions: 120W × 74H × 60D cm",
    );
    expect(within(hero).queryByText(/Folded:/)).not.toBeInTheDocument();
    expect(
      within(hero).queryByRole("link", { name: "View full dimensions →" }),
    ).not.toBeInTheDocument();
    expect(
      within(dimensions).queryByRole("button", { name: "Size guide" }),
    ).toBeNull();
    const colorLegend = options.closest("fieldset")!.querySelector("legend")!;
    expect(
      within(colorLegend as HTMLElement).getByRole("button", { name: "Size guide" }),
    ).toBeVisible();

    // Service assurances stand on their own: no delivery estimate beside
    // them and no card drawn around them.
    expect(assurances).toHaveAccessibleName("Service assurances");
    expect(within(assurances).getByText("COD & Free Shipping")).toBeVisible();
    expect(within(assurances).getByText("Arrives as fast as 7 days")).toBeVisible();
    expect(
      within(assurances).getByText("7-Day Return & Exchange"),
    ).toBeVisible();
    expect(within(hero).queryByText(/Estimated delivery/i)).toBeNull();
    expect(within(hero).queryByText(/Metro Manila/)).toBeNull();
    expect(assurances.className).not.toMatch(/\brounded-lg\b/);

    // Quantity and both purchase actions share one row.
    expect(buyRow).toContainElement(within(buyRow).getByTestId("qty"));
    expect(buyRow).toContainElement(orderNow);
    expect(buyRow).toContainElement(addToCart);

    expect(orderNow).toHaveClass("bg-cta");
    expect(addToCart).not.toHaveClass("bg-cta");
  });

  it("places the desktop size guide beside the first option when there is no Size option", async () => {
    const item = structuredClone(product);
    item.options = [item.options.find((option) => option.id === "color")!];
    item.variants = [
      { ...item.variants[0], id: "red", name: "Red", combinationKey: "color:red", optionValueIds: ["red"] },
      { ...item.variants[2], id: "blue", name: "Blue", combinationKey: "color:blue", optionValueIds: ["blue"] },
    ];
    item.defaultDisplayVariantId = "red";
    Object.assign(item, { width: 120, height: 74, depth: 60 });
    const user = userEvent.setup();
    renderPdp({ item, variantId: "red" });

    const colorGroup = screen.getByRole("group", { name: "Color" });
    const colorLegend = colorGroup.closest("fieldset")!.querySelector("legend")!;
    const guide = within(colorLegend as HTMLElement).getByRole("button", { name: "Size guide" });
    expect(guide).toBeVisible();
    expect(screen.getByTestId("pdp-dimensions-summary")).not.toContainElement(guide);
    await user.click(guide);
    expect(screen.getByRole("dialog", { name: "Product details" })).toBeInTheDocument();
  });

  it("keeps the desktop size guide in the dimensions row when the product has no options", () => {
    const item = structuredClone(product);
    item.options = [];
    item.variants = [
      { ...item.variants[0], id: "default", name: "Default", combinationKey: "", optionValueIds: [] },
    ];
    item.defaultDisplayVariantId = "default";
    Object.assign(item, { width: 120, height: 74, depth: 60 });
    renderPdp({ item, variantId: "default" });

    const summary = screen.getByTestId("pdp-dimensions-summary");
    expect(within(summary).getByRole("button", { name: "Size guide" })).toBeVisible();
    expect(screen.getAllByRole("button", { name: "Size guide" })).toHaveLength(1);
    expect(document.querySelector("fieldset")).toBeNull();
  });

  it("hides the selling-point row when the product carries no solution tags", () => {
    renderPdp({ item: { ...product, solutions: [] } });

    expect(
      within(screen.getByTestId("pdp-purchase")).queryByRole("list", {
        name: "Selling points",
      }),
    ).not.toBeInTheDocument();
  });

  it("hides the tagline on phones while keeping it from sm up", () => {
    const item: Product = {
      ...product,
      tagline: "A compact chair for flexible homes.",
      availableMediaScopes: { optionValueIds: [], variantIds: [] },
    };
    renderPdp({ item, variantId: "red-small" });

    const tagline = screen.getByText("A compact chair for flexible homes.");
    expect(tagline.classList.contains("hidden")).toBe(true);
    expect(tagline.classList.contains("sm:block")).toBe(true);
  });

  it("keeps the selling points and the assurances to one slidable row on phones", () => {
    const item: Product = {
      ...product,
      solutions: ["FOLDABLE", "MOBILE"],
      availableMediaScopes: { optionValueIds: [], variantIds: [] },
    };
    renderPdp({ item, variantId: "red-small" });

    const hero = screen.getByTestId("pdp-purchase");

    // Tags stay complete in one native horizontal row without extra controls.
    const sellingPoints = within(hero).getByRole("list", {
      name: "Selling points",
    });
    expect(sellingPoints.className).toMatch(/\bflex-nowrap\b/);
    expect(sellingPoints.className).toMatch(/\boverflow-x-auto\b/);
    expect(sellingPoints.className).not.toMatch(/\bsm:flex-wrap\b/);
    expect(sellingPoints).toHaveAttribute("tabindex", "0");
    expect(within(sellingPoints).queryByRole("button")).toBeNull();
    within(sellingPoints)
      .getAllByRole("listitem")
      .forEach((pill) => expect(pill).toHaveClass("shrink-0", "whitespace-nowrap", "text-sm"));

    // The assurances are one row with no card: a phone that cannot fit them
    // scrolls the row sideways instead of stacking the lines.
    const assurances = within(hero).getByTestId("pdp-delivery");
    expect(assurances).toHaveAccessibleName("Service assurances");
    expect(assurances.className).toMatch(/\bflex-nowrap\b/);
    expect(assurances.className).toMatch(/\boverflow-x-auto\b/);
    expect(assurances.className).not.toMatch(/\brounded-lg\b/);
    const items = within(assurances).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    items.forEach((item) =>
      expect(item).toHaveClass("shrink-0", "whitespace-nowrap"),
    );
    // The delivery estimate is gone from the purchase island.
    expect(within(hero).queryByText(/Estimated delivery/i)).toBeNull();
  });
});

describe("shared-state sticky buy", () => {
  it("tracks the current selection and quantity and hands the add to the drawer picker once", async () => {
    installMediaFetch();
    const observer = installStickyObserver();
    const user = userEvent.setup();
    renderPdp({ variantId: "blue-large" });

    observer.leave();
    const sticky = screen.getByTestId("sticky-buy");
    expect(within(sticky).getAllByText("Blue / Large")).toHaveLength(2);
    // The shop's live price follows the selection.
    expect(within(sticky).getAllByText("₱120.00")).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "Red" }));
    await user.click(screen.getByRole("button", { name: "Small" }));

    expect(within(sticky).getAllByText("Red / Small")).toHaveLength(2);
    expect(within(sticky).getAllByText("₱100.00")).toHaveLength(1);

    await user.click(
      within(sticky).getByRole("button", {
        name: "Increase sticky quantity",
      }),
    );
    expect(screen.getByTestId("qty")).toHaveTextContent("2");
    expect(screen.getByTestId("sticky-qty")).toHaveTextContent("2");

    await user.click(screen.getByTestId("sticky-add-to-cart"));

    // The drawer owns the confirmation: the picker opens pre-set to the
    // chosen combination AND quantity, and nothing is added until its own
    // Confirm.
    expect(cart.openPicker).toHaveBeenCalledTimes(1);
    expect(cart.openPicker).toHaveBeenCalledWith(product, {
      initialVariantId: "red-small",
      initialQuantity: 2,
      intent: "ADD_TO_CART",
    });
    expect(cart.addItem).not.toHaveBeenCalled();
    expect(
      tracking.track.mock.calls.filter(([name]) => name === "AddToCart"),
    ).toHaveLength(0);
    expect(
      tracking.trackCustom.mock.calls.filter(
        ([name]) => name === "variant_confirm",
      ),
    ).toHaveLength(0);
  });

  it("opens the same drawer picker for a sticky Order Now, carrying the order-now intent", async () => {
    const observer = installStickyObserver();
    const user = userEvent.setup();
    renderPdp();

    observer.leave();
    await user.click(screen.getByTestId("sticky-order-now"));

    // Both purchase actions share one picker; the intent is what makes the
    // confirmation go to checkout instead of the cart.
    expect(cart.openPicker).toHaveBeenCalledWith(product, {
      initialVariantId: null,
      initialQuantity: 1,
      intent: "ORDER_NOW",
    });
    expect(navigation.push).not.toHaveBeenCalled();
  });
});

describe("ProductOptionSelector", () => {
  it("renders accessible IMAGE/SWATCH/TEXT choices and marks impossible choices disabled", async () => {
    const user = userEvent.setup();
    render(
      <PdpPurchaseProvider product={product}>
        <ProductOptionSelector lineId="primary" />
      </PdpPurchaseProvider>,
    );

    expect(screen.getByRole("group", { name: "Color" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Red" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await user.click(screen.getByRole("button", { name: "Blue" }));
    expect(screen.getByRole("button", { name: "Small" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Large" })).toBeEnabled();
  });

  it("renders IMAGE values with both a thumbnail and visible label", () => {
    const imageProduct: Product = {
      ...product,
      options: product.options.map((option) =>
        option.id === "color"
          ? { ...option, presentation: "IMAGE" as const }
          : option,
      ),
    };
    render(
      <PdpPurchaseProvider product={imageProduct}>
        <ProductOptionSelector lineId="primary" />
      </PdpPurchaseProvider>,
    );

    const red = screen.getByRole("button", { name: "Red" });
    expect(within(red).getByRole("img", { name: "Red fabric" })).toHaveAttribute(
      "src",
      "/red-thumb.jpg",
    );
    expect(within(red).getByText("Red")).toBeVisible();
  });

  it("shares the canonical primary-line selection across desktop and mobile renderers", async () => {
    const user = userEvent.setup();
    render(
      <PdpPurchaseProvider product={product}>
        <ProductOptionSelector lineId="primary" instanceId="desktop" />
        <ProductOptionSelector lineId="primary" instanceId="mobile" />
      </PdpPurchaseProvider>,
    );

    const blueButtons = screen.getAllByRole("button", { name: "Blue" });
    await user.click(blueButtons[0]);
    expect(blueButtons).toHaveLength(2);
    for (const button of blueButtons) {
      expect(button).toHaveAttribute("aria-pressed", "true");
    }
  });

  it("supports keyboard focus and activation with native buttons", async () => {
    const user = userEvent.setup();
    render(
      <PdpPurchaseProvider product={product}>
        <ProductOptionSelector lineId="primary" />
      </PdpPurchaseProvider>,
    );

    await user.tab();
    expect(screen.getByRole("button", { name: "Red" })).toHaveFocus();
    await user.keyboard(" ");
    expect(screen.getByRole("button", { name: "Red" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("renders SIZE image values as compact cards without fixed measurements when multiple sizes exist", async () => {
    const item = sizeCardProduct();
    render(
      <PdpPurchaseProvider product={item}>
        <ProductOptionSelector lineId="primary" sizeCards />
      </PdpPurchaseProvider>,
    );

    const group = screen.getByRole("group", { name: "Size" });
    expect(group.className).toMatch(/\bgrid-cols-2\b/);

    const standard = within(group).getByRole("button", { name: "Standard · 93 cm" });
    const tall = within(group).getByRole("button", { name: "Tall · 121.5 cm" });
    const standardCard = standard.parentElement!;
    const tallCard = tall.parentElement!;
    const standardThumb = within(group).getByRole("button", {
      name: "View Standard · 93 cm size image",
    });
    expect(within(standardThumb).getByRole("img", { name: "Standard cabinet" })).toHaveAttribute(
      "src",
      "/standard.jpg",
    );
    expect(within(standard).getByText("Standard · 93 cm")).toBeVisible();
    expect(within(group).queryByText("93 cm")).not.toBeInTheDocument();
    expect(within(tall).getByText("Tall · 121.5 cm")).toBeVisible();
    expect(standard).not.toHaveAttribute("aria-describedby");
    expect(tall).not.toHaveAttribute("aria-describedby");

    expect(standard).toHaveAttribute("aria-pressed", "false");
    expect(within(standardCard).queryByTestId("option-selected-check")).not.toBeInTheDocument();

    await userEvent.setup().click(tall);
    expect(tall).toHaveAttribute("aria-pressed", "true");
    expect(within(tallCard).getByTestId("option-selected-check")).toBeVisible();
  });

  it("opens a size thumbnail full-screen with zoom without changing the selection", async () => {
    const user = userEvent.setup();
    render(
      <PdpPurchaseProvider product={sizeCardProduct()}>
        <ProductOptionSelector lineId="primary" sizeCards />
      </PdpPurchaseProvider>,
    );

    const group = screen.getByRole("group", { name: "Size" });
    const standard = within(group).getByRole("button", { name: "Standard · 93 cm" });
    expect(standard).toHaveAttribute("aria-pressed", "false");

    await user.click(
      within(group).getByRole("button", { name: "View Standard · 93 cm size image" }),
    );

    const dialog = screen.getByRole("dialog", { name: "Size image" });
    expect(within(dialog).getByRole("img", { name: "Standard cabinet" })).toHaveAttribute(
      "src",
      "/standard.jpg",
    );
    const zoomLabel = within(dialog).getByTestId("option-image-zoom");
    expect(zoomLabel).toHaveTextContent("100%");
    expect(within(dialog).getByRole("button", { name: "Zoom out" })).toBeDisabled();

    await user.click(within(dialog).getByRole("button", { name: "Zoom in" }));
    expect(zoomLabel).toHaveTextContent("150%");
    await user.click(within(dialog).getByRole("button", { name: "Zoom out" }));
    expect(zoomLabel).toHaveTextContent("100%");

    // Viewing the diagram never changes the selected configuration.
    expect(standard).toHaveAttribute("aria-pressed", "false");

    await user.click(within(dialog).getByRole("button", { name: "Close image" }));
    expect(screen.queryByRole("dialog", { name: "Size image" })).toBeNull();
  });

  it("lets the mobile drawer size image open the viewer while the label still selects", async () => {
    const user = userEvent.setup();
    render(
      <PdpPurchaseProvider product={sizeCardProduct()}>
        <ProductOptionSelector lineId="primary" imageCards />
      </PdpPurchaseProvider>,
    );

    const group = screen.getByRole("group", { name: "Size" });
    const thumb = within(group).getByRole("button", {
      name: "View Standard · 93 cm size image",
    });
    expect(within(thumb).getByRole("img", { name: "Standard cabinet" })).toBeVisible();
    await user.click(thumb);
    expect(
      within(screen.getByRole("dialog", { name: "Size image" })).getByRole("img", {
        name: "Standard cabinet",
      }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Close image" }));

    const select = within(group).getByRole("button", { name: "Standard · 93 cm" });
    await user.click(select);
    expect(select).toHaveAttribute("aria-pressed", "true");
  });

  it("closes the size image viewer with Escape and with a backdrop click", async () => {
    const user = userEvent.setup();
    render(
      <PdpPurchaseProvider product={sizeCardProduct()}>
        <ProductOptionSelector lineId="primary" sizeCards />
      </PdpPurchaseProvider>,
    );

    await user.click(screen.getByRole("button", { name: "View Tall · 121.5 cm size image" }));
    expect(
      within(screen.getByRole("dialog", { name: "Size image" })).getByRole("img", {
        name: "Tall cabinet",
      }),
    ).toHaveAttribute("src", "/tall.jpg");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Size image" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "View Tall · 121.5 cm size image" }));
    await user.click(screen.getByRole("dialog", { name: "Size image" }));
    expect(screen.queryByRole("dialog", { name: "Size image" })).toBeNull();
  });

  it("keeps the card selection on the same provider state as the purchase island", async () => {
    const item = sizeCardProduct();
    function Probe() {
      const { primaryDerived } = usePdpPurchase();
      return <output data-testid="resolved">{primaryDerived.resolvedVariant?.id ?? "none"}</output>;
    }
    render(
      <PdpPurchaseProvider product={item}>
        <ProductOptionSelector lineId="primary" sizeCards />
        <Probe />
      </PdpPurchaseProvider>,
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Red" }));
    await user.click(screen.getByRole("button", { name: "Tall · 121.5 cm" }));
    expect(screen.getByTestId("resolved")).toHaveTextContent("red-large");
    expect(screen.getByRole("button", { name: "Tall · 121.5 cm" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("omits per-card dimensions and aria descriptions for multiple sizes", async () => {
    const item = sizeCardProduct();
    Object.assign(
      item.variants.find((variant) => variant.id === "blue-large")!.sku!,
      { productHeight: 130 },
    );
    render(
      <PdpPurchaseProvider product={item}>
        <ProductOptionSelector lineId="primary" sizeCards />
      </PdpPurchaseProvider>,
    );

    const group = screen.getByRole("group", { name: "Size" });
    const tall = within(group).getByRole("button", { name: "Tall · 121.5 cm" });
    expect(within(group).queryByText("24W × 130H × 28D cm")).not.toBeInTheDocument();
    expect(tall).not.toHaveAttribute("aria-describedby");
    expect(within(tall).getByText("Tall · 121.5 cm")).toBeVisible();
    await userEvent.setup().click(screen.getByRole("button", { name: "Blue" }));
    expect(within(group).queryByText("24W × 130H × 28D cm")).not.toBeInTheDocument();
    expect(within(tall).getByText("Tall · 121.5 cm")).toBeVisible();
  });

  it("uses a single full-width card for one value and falls back to inline buttons without thumbnails", () => {
    const singleValue = sizeCardProduct();
    singleValue.options = singleValue.options.map((option) =>
      option.id === "size" ? { ...option, values: option.values.slice(0, 1) } : option,
    );
    const { unmount } = render(
      <PdpPurchaseProvider product={singleValue}>
        <ProductOptionSelector lineId="primary" sizeCards />
      </PdpPurchaseProvider>,
    );
    const singleGroup = screen.getByRole("group", { name: "Size" });
    expect(singleGroup.className).toMatch(/\bgrid-cols-1\b/);
    expect(within(singleGroup).getByText("24W × 93H × 28D cm")).toBeVisible();
    expect(within(singleGroup).getByRole("button", { name: "Standard" }))
      .toHaveAccessibleDescription("24W × 93H × 28D cm");
    unmount();

    const noThumbs = sizeCardProduct();
    noThumbs.options = noThumbs.options.map((option) =>
      option.id === "size"
        ? {
            ...option,
            values: option.values.map((value) => ({
              ...value,
              thumbnailUrl: null,
              thumbnailAlt: null,
            })),
          }
        : option,
    );
    render(
      <PdpPurchaseProvider product={noThumbs}>
        <ProductOptionSelector lineId="primary" sizeCards />
      </PdpPurchaseProvider>,
    );
    const group = screen.getByRole("group", { name: "Size" });
    expect(group.className).toMatch(/\bflex-wrap\b/);
    expect(group.className).not.toMatch(/\bgrid\b/);
  });

  it("hides per-card dimensions for multiple sizes while keeping their labels", () => {
    const item = sizeCardProduct();
    const byId = new Map(item.variants.map((variant) => [variant.id, variant]));
    Object.assign(byId.get("red-small")!.sku!, {
      productWidth: 94,
      productHeight: 93,
      productDepth: 43,
    });
    Object.assign(byId.get("red-large")!.sku!, {
      productWidth: 141,
      productHeight: 120,
      productDepth: 60,
    });
    // Both colours carry the same measurements for each size.
    Object.assign(byId.get("blue-large")!.sku!, {
      productWidth: 141,
      productHeight: 120,
      productDepth: 60,
    });
    const size = item.options.find((option) => option.id === "size")!;
    size.values = [
      { ...size.values[0], label: "Standard" },
      { ...size.values[1], label: "Tall" },
    ];
    render(
      <PdpPurchaseProvider product={item}>
        <ProductOptionSelector lineId="primary" sizeCards />
      </PdpPurchaseProvider>,
    );

    const group = screen.getByRole("group", { name: "Size" });
    expect(within(group).queryByText("94W × 93H × 43D cm")).not.toBeInTheDocument();
    expect(within(group).queryByText("141W × 120H × 60D cm")).not.toBeInTheDocument();
    expect(within(group).getByText("Standard")).toBeVisible();
    expect(within(group).getByText("Tall")).toBeVisible();
  });

  it("keeps full option labels without measurement descriptions when multiple sizes exist", async () => {
    const item = sizeCardProduct();
    item.variants.find((variant) => variant.id === "blue-large")!.sku!.productHeight = 130;
    render(
      <PdpPurchaseProvider product={item}>
        <ProductOptionSelector lineId="primary" sizeCards />
      </PdpPurchaseProvider>,
    );
    const tall = screen.getByRole("button", { name: "Tall · 121.5 cm" });
    expect(within(tall).queryByText("121.5 cm")).not.toBeInTheDocument();
    expect(within(tall).getByText("Tall · 121.5 cm")).toBeVisible();
    await userEvent.setup().click(screen.getByRole("button", { name: "Red" }));
    expect(within(tall).queryByText("121.5 cm")).not.toBeInTheDocument();
    expect(within(tall).getByText("Tall · 121.5 cm")).toBeVisible();
  });

  it("does not quote a disabled SKU's measurement or borrow dimensions for a bundle", async () => {
    const item = sizeCardProduct();
    item.width = 999;
    item.variants.find((variant) => variant.id === "blue-small-disabled")!.sku!.productHeight = 999;
    item.variants.find((variant) => variant.id === "blue-large")!.sku!.specificationSource = "BUNDLE_COMPONENTS";
    render(
      <PdpPurchaseProvider product={item}>
        <ProductOptionSelector lineId="primary" sizeCards />
      </PdpPurchaseProvider>,
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "Blue" }));
    const standard = screen.getByRole("button", { name: "Standard · 93 cm" });
    const tall = screen.getByRole("button", { name: "Tall · 121.5 cm" });
    expect(standard).toBeDisabled();
    expect(within(standard).queryByText(/in$/)).not.toBeInTheDocument();
    expect(within(tall).queryByText(/in$/)).not.toBeInTheDocument();
    expect(within(tall).getByText("Tall · 121.5 cm")).toBeVisible();
  });

  it("adapts size cards to the container and prioritizes existing thumbnails on TEXT sizes", () => {
    const item = sizeCardProduct();
    item.options.find((option) => option.id === "size")!.presentation = "TEXT";
    render(
      <PdpPurchaseProvider product={item}>
        <ProductOptionSelector lineId="primary" sizeCards />
      </PdpPurchaseProvider>,
    );
    const group = screen.getByRole("group", { name: "Size" });
    expect(group.parentElement).toHaveClass("@container");
    expect(group).toHaveClass("grid-cols-1", "@min-[21rem]:grid-cols-2");
    expect(within(group).getByRole("img", { name: "Standard cabinet" })).toBeVisible();
  });

  it("leaves the shared drawer selector's existing presentation unchanged", () => {
    render(
      <PdpPurchaseProvider product={sizeCardProduct()}>
        <ProductOptionSelector lineId="primary" />
      </PdpPurchaseProvider>,
    );
    const group = screen.getByRole("group", { name: "Size" });
    expect(group).toHaveClass("flex-wrap");
    expect(within(group).queryByTestId("option-selected-check")).not.toBeInTheDocument();
    expect(within(group).getByText("Standard · 93 cm")).toBeVisible();
  });

  it("uses the card layout on the PDP purchase island without changing other selectors", () => {
    renderPdp({ item: sizeCardProduct(), variantId: "red-small" });
    const hero = screen.getByTestId("pdp-purchase");
    const group = within(hero).getByRole("group", { name: "Size" });
    expect(group.className).toMatch(/\bgrid-cols-2\b/);
    expect(
      within(group).getByRole("img", { name: "Standard cabinet" }),
    ).toHaveAttribute("src", "/standard.jpg");
  });
});

describe("PDP option confirmation and deep links", () => {
  it("keeps the CTA labels stable and the default variant display-only", () => {
    renderPdp();

    expect(screen.getAllByText("₱100.00")[0]).toBeVisible();
    // The labels never change with resolution: the pickers are what resolve.
    expect(screen.getByTestId("add-to-cart")).toHaveTextContent("ADD TO CART");
    expect(screen.getByTestId("order-now")).toHaveTextContent("ORDER NOW");
    expect(screen.getByRole("button", { name: "Red" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(cart.addItem).not.toHaveBeenCalled();
  });

  it("opens the drawer picker pre-set to the deep-linked variant instead of adding directly", async () => {
    installMediaFetch();
    navigation.search = new URLSearchParams("campaign=spring&variant=blue-large");
    window.history.replaceState(
      {},
      "",
      "/products/chair?campaign=spring&variant=blue-large",
    );
    const user = userEvent.setup();
    renderPdp({ variantId: "blue-large" });

    expect(screen.getAllByText("₱120.00")[0]).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole("img", { name: "Blue chair one" })).toBeVisible(),
    );
    const trigger = screen.getByTestId("add-to-cart");
    trigger.focus();
    await user.click(trigger);

    expect(cart.openPicker).toHaveBeenCalledTimes(1);
    expect(cart.openPicker).toHaveBeenCalledWith(product, {
      initialVariantId: "blue-large",
      initialQuantity: 1,
      intent: "ADD_TO_CART",
    });
    expect(
      screen.queryByRole("dialog", { name: "Confirm your options" }),
    ).not.toBeInTheDocument();
    expect(cart.addItem).not.toHaveBeenCalled();
    expect(tracking.track).not.toHaveBeenCalledWith(
      "AddToCart",
      expect.anything(),
    );
  });

  it("hands an Order Now to the drawer picker without navigating the PDP", async () => {
    installMediaFetch();
    navigation.search = new URLSearchParams("variant=blue-large");
    const user = userEvent.setup();
    renderPdp({ variantId: "blue-large" });

    await user.click(screen.getByTestId("order-now"));

    // Order Now rides the same picker as Add to Cart; only the confirmation
    // inside the drawer reaches checkout, so the PDP itself neither navigates
    // nor converts here (QuickAddView owns the checkout handoff and its
    // variant_confirm).
    expect(cart.openPicker).toHaveBeenCalledWith(product, {
      initialVariantId: "blue-large",
      initialQuantity: 1,
      intent: "ORDER_NOW",
    });
    expect(navigation.push).not.toHaveBeenCalled();
    expect(tracking.track.mock.calls.map(([name]) => name)).toEqual([
      "ViewContent",
    ]);
  });

  it("still routes an already-confirmed Order Now through the picker", async () => {
    installMediaFetch();
    const user = userEvent.setup();
    renderPdp();

    // Both groups explicitly touched: the combination is complete and
    // confirmed, and Order Now still asks in the same picker before checkout.
    await user.click(screen.getByRole("button", { name: "Red" }));
    await user.click(screen.getByRole("button", { name: "Small" }));
    await user.click(screen.getByTestId("order-now"));

    expect(cart.openPicker).toHaveBeenCalledWith(product, {
      initialVariantId: "red-small",
      initialQuantity: 1,
      intent: "ORDER_NOW",
    });
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("hands every add-to-cart to the drawer pre-set to the current combination", async () => {
    installMediaFetch();
    const user = userEvent.setup();
    renderPdp();

    await user.click(screen.getByRole("button", { name: "Red" }));
    await user.click(screen.getByRole("button", { name: "Small" }));
    await user.click(screen.getByTestId("add-to-cart"));
    expect(cart.openPicker).toHaveBeenLastCalledWith(product, {
      initialVariantId: "red-small",
      initialQuantity: 1,
      intent: "ADD_TO_CART",
    });
    expect(cart.addItem).not.toHaveBeenCalled();

    // A later mutation flows into the next picker opening — the drawer is
    // never pre-set to a stale combination.
    await user.click(screen.getByRole("button", { name: "Blue" }));
    await user.click(screen.getByRole("button", { name: "Large" }));
    await user.click(screen.getByTestId("add-to-cart"));
    expect(cart.openPicker).toHaveBeenLastCalledWith(product, {
      initialVariantId: "blue-large",
      initialQuantity: 1,
      intent: "ADD_TO_CART",
    });
    expect(cart.openPicker).toHaveBeenCalledTimes(2);
    expect(
      screen.queryByRole("dialog", { name: "Confirm your options" }),
    ).not.toBeInTheDocument();
    expect(cart.addItem).not.toHaveBeenCalled();
  });

  it("offers one merged action for an out-of-stock combination and hides Order Now", async () => {
    const user = userEvent.setup();
    renderPdp();

    await user.click(screen.getByRole("button", { name: "Red" }));
    await user.click(screen.getByRole("button", { name: "Large" }));
    expect(screen.getByTestId("stock-state")).toHaveTextContent("Out of Stock");

    // An unavailable item has one entry: the restock alert that also keeps
    // the item saved. There is no second add-to-cart button next to it.
    expect(screen.queryByTestId("order-now")).not.toBeInTheDocument();
    expect(screen.queryByTestId("add-to-cart")).not.toBeInTheDocument();
    const notify = screen.getByTestId("notify-me");
    expect(notify).toHaveTextContent("Notify me when available");

    // It asks for the contact first; the item is only saved once the alert
    // is registered.
    await user.click(notify);
    expect(cart.openPicker).not.toHaveBeenCalled();
    expect(cart.addItem).not.toHaveBeenCalled();
    expect(navigation.push).not.toHaveBeenCalledWith(
      expect.stringContaining("/checkout"),
      expect.anything(),
    );
  });

  it("hands a confirmed Order Now to the picker exactly once", async () => {
    navigation.search = new URLSearchParams("variant=blue-large");
    const user = userEvent.setup();
    renderPdp({ variantId: "blue-large" });

    await user.click(screen.getByTestId("order-now"));

    // The handoff is a single picker opening; checkout happens only from the
    // picker's own confirmation (covered by QuickAddView).
    expect(cart.openPicker).toHaveBeenCalledTimes(1);
    expect(cart.openPicker).toHaveBeenCalledWith(product, {
      initialVariantId: "blue-large",
      initialQuantity: 1,
      intent: "ORDER_NOW",
    });
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("lets a single selectable SKU resolve and add directly", async () => {
    const single = {
      ...product,
      id: "single-product",
      variants: [product.variants[0]],
      options: product.options.map((option) => ({
        ...option,
        values: option.values.filter((value) =>
          product.variants[0].optionValueIds.includes(value.id),
        ),
      })),
      availableMediaScopes: { optionValueIds: [], variantIds: [] },
    };
    const user = userEvent.setup();
    renderPdp({ item: single });

    expect(screen.queryByText("Choose Color")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("add-to-cart"));
    await waitFor(() =>
      expect(cart.addItem).toHaveBeenCalledWith({
        skuId: "sku-red-small",
        quantity: 1,
      }),
    );
    expect(screen.queryByRole("dialog", { name: "Confirm your options" })).not.toBeInTheDocument();
  });

  it("adds a deep-linked single selectable SKU directly without asking to confirm options", async () => {
    const single = {
      ...product,
      id: "single-product",
      variants: [product.variants[0]],
      options: product.options.map((option) => ({
        ...option,
        values: option.values.filter((value) =>
          product.variants[0].optionValueIds.includes(value.id),
        ),
      })),
      availableMediaScopes: { optionValueIds: [], variantIds: [] },
    };
    installMediaFetch();
    navigation.search = new URLSearchParams("variant=red-small");
    window.history.replaceState({}, "", "/products/chair?variant=red-small");
    const user = userEvent.setup();
    renderPdp({ item: single, variantId: "red-small" });

    await user.click(screen.getByTestId("add-to-cart"));

    await waitFor(() =>
      expect(cart.addItem).toHaveBeenCalledWith({
        skuId: "sku-red-small",
        quantity: 1,
      }),
    );
    expect(
      screen.queryByRole("dialog", { name: "Confirm your options" }),
    ).not.toBeInTheDocument();
  });

  it("sends a deep-linked single selectable SKU Order Now straight to checkout", async () => {
    const single = {
      ...product,
      id: "single-product",
      variants: [product.variants[0]],
      options: product.options.map((option) => ({
        ...option,
        values: option.values.filter((value) =>
          product.variants[0].optionValueIds.includes(value.id),
        ),
      })),
      availableMediaScopes: { optionValueIds: [], variantIds: [] },
    };
    installMediaFetch();
    navigation.search = new URLSearchParams("variant=red-small");
    window.history.replaceState({}, "", "/products/chair?variant=red-small");
    const user = userEvent.setup();
    renderPdp({ item: single, variantId: "red-small" });

    await user.click(screen.getByTestId("order-now"));

    expect(navigation.push).toHaveBeenCalledWith(
      "/checkout?skuId=sku-red-small&qty=1&slug=chair",
    );
    expect(
      screen.queryByRole("dialog", { name: "Confirm your options" }),
    ).not.toBeInTheDocument();
  });

  it("routes a mobile single-SKU add through the product drawer so quantity stays explicit", async () => {
    const single = {
      ...product,
      id: "single-product",
      variants: [product.variants[0]],
      options: product.options.map((option) => ({
        ...option,
        values: option.values.filter((value) =>
          product.variants[0].optionValueIds.includes(value.id),
        ),
      })),
      availableMediaScopes: { optionValueIds: [], variantIds: [] },
    };
    installDesktopViewport(false);
    const user = userEvent.setup();
    renderPdp({ item: single });

    await user.click(screen.getByTestId("sticky-add-to-cart"));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "ADD TO CART" }));

    await waitFor(() =>
      expect(cart.addItem).toHaveBeenCalledWith(
        { skuId: "sku-red-small", quantity: 1 },
        expect.anything(),
      ),
    );
    expect(cart.openPicker).not.toHaveBeenCalled();
  });

  it("validates the New Address dialog and sends a mobile single-SKU Order Now to the further confirmation step", async () => {
    const single = {
      ...product,
      id: "single-product",
      variants: [product.variants[0]],
      options: product.options.map((option) => ({
        ...option,
        values: option.values.filter((value) =>
          product.variants[0].optionValueIds.includes(value.id),
        ),
      })),
      availableMediaScopes: { optionValueIds: [], variantIds: [] },
    };
    installDesktopViewport(false);
    installMediaFetch();
    const user = userEvent.setup();
    renderPdp({ item: single });

    await user.click(screen.getByTestId("sticky-order-now"));
    const addressDialog = await screen.findByRole("dialog", { name: "New Address" });
    await user.click(within(addressDialog).getByTestId("checkout-address-submit"));

    expect(navigation.push).not.toHaveBeenCalled();
    expect(within(addressDialog).getByText("Please enter your name.")).toBeInTheDocument();
    expect(within(addressDialog).getByText("Please enter your mobile number.")).toBeInTheDocument();
    expect(within(addressDialog).getByText("Please enter your province.")).toBeInTheDocument();
    expect(within(addressDialog).getByText("Please enter your full address.")).toBeInTheDocument();

    const drawer = screen.getByRole("dialog", { name: product.name });
    await fillDrawerDeliveryDetails(user, drawer);
    await user.click(within(drawer).getByRole("button", { name: "ORDER NOW" }));

    expect(navigation.push).toHaveBeenCalledWith("/checkout/confirm");
    expect(cart.openPicker).not.toHaveBeenCalled();
    const draft = readCheckoutDraft();
    expect(draft?.customer).toMatchObject({
      name: "Ana Santos",
      phone: "09171234567",
      province: "Metro Manila",
      streetAddress: "123 Mabini St",
    });
    expect(draft?.customer.city).toBeTruthy();
    expect(draft?.customerNote).toBe("Call before delivery");
    expect(draft?.paymentMethod).toBe("COD");
    expect(draft?.selection).toMatchObject({
      kind: "PDP_INLINE",
      productSlug: "chair",
      items: [{ skuId: "sku-red-small", quantity: 1 }],
    });
    expect(tracking.track).toHaveBeenCalledWith(
      "InitiateCheckout",
      expect.objectContaining({ content_ids: ["sku-red-small"], value: 100, currency: "PHP" }),
      expect.objectContaining({ eventID: expect.any(String) }),
    );
    expect(tracking.trackCustom).toHaveBeenCalledWith(
      "variant_confirm",
      expect.objectContaining({ sku_id: "sku-red-small", source: "PDP" }),
    );
  });

  it("runs the GCash order in place when the mobile drawer submits, without a confirm page in between", async () => {
    installDesktopViewport(false);
    installMediaFetch();
    const user = userEvent.setup();
    renderPdp({ variantId: "red-small" });

    await user.click(screen.getByRole("button", { name: "Choose product options" }));
    const dialog = screen.getByRole("dialog");
    const gcash = await within(dialog).findByTestId("payment-method-gcash");
    await user.click(gcash);
    await fillDrawerDeliveryDetails(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "ORDER NOW" }));

    // The order is created on the PDP in a full-screen overlay, so the
    // confirmation page never flashes before the GCash payment page.
    await waitFor(() =>
      expect(screen.getByTestId("confirm-overlay-stub")).toHaveAttribute(
        "data-autoplace",
        "true",
      ),
    );
    expect(navigation.push).not.toHaveBeenCalledWith("/checkout/confirm?auto=1");
    expect(readCheckoutDraft()?.paymentMethod).toBe("GCASH");
  });

  it("places the checkout-style address card and New Address dialog above the summary without a Select options title", async () => {
    installDesktopViewport(false);
    installMediaFetch();
    const user = userEvent.setup();
    renderPdp({ variantId: "red-small" });

    await user.click(screen.getByRole("button", { name: "Choose product options" }));
    const dialog = screen.getByRole("dialog", { name: product.name });
    expect(within(dialog).queryByRole("heading", { name: "Select options" })).toBeNull();
    expect(within(dialog).getByTestId("drawer-need-help")).toHaveTextContent("09293714113");
    expect(within(dialog).getByTestId("drawer-need-help")).not.toHaveTextContent("9am–6pm");
    expect(within(dialog).getByRole("textbox", { name: "Order note" })).toBeInTheDocument();

    const addressCard = within(dialog)
      .getByTestId("drawer-open-address")
      .closest("section") as HTMLElement;
    expect(within(addressCard).getByText("Delivery Address")).toBeInTheDocument();
    expect(
      within(addressCard).getByText("No delivery address yet — add one to continue."),
    ).toBeInTheDocument();
    const summary = within(dialog).getByTestId("drawer-summary");
    expect(
      addressCard.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await user.click(within(addressCard).getByTestId("drawer-open-address"));
    const addressDialog = await screen.findByRole("dialog", { name: "New Address" });
    expect(within(addressDialog).queryByRole("textbox", { name: /email/i })).toBeNull();
    expect(within(addressDialog).getByRole("textbox", { name: /Full Name/i })).toBeInTheDocument();
    expect(within(addressDialog).getByRole("textbox", { name: /Phone Number/i })).toBeInTheDocument();
    expect(within(addressDialog).getByTestId("checkout-region-trigger")).toHaveTextContent(
      "Region, Province, City, Barangay",
    );
    expect(within(addressDialog).getByRole("textbox", { name: /Street Name/i })).toBeInTheDocument();
  });

  it("shows the subscriber discount under the drawer price and applies the revealed code to the order draft", async () => {
    installDesktopViewport(false);
    installMediaFetch();
    const user = userEvent.setup();
    const offerRequested = vi.fn();
    const stop = onNewsletterOfferRequest(offerRequested);
    renderPdp({ variantId: "red-small" });

    await user.click(screen.getByRole("button", { name: "Choose product options" }));
    const dialog = screen.getByRole("dialog");
    const offer = within(dialog).getByTestId("drawer-subscribe-offer");
    expect(offer).toHaveTextContent("-₱99");
    expect(offer).toHaveTextContent("Use");
    expect(offer).not.toHaveAttribute("data-applied");
    await user.click(offer);
    expect(offerRequested).toHaveBeenCalledTimes(1);
    stop();

    act(() => grantNewsletterCode("WELCOME59"));
    const applied = await within(dialog).findByTestId("drawer-subscribe-offer");
    expect(applied).toHaveAttribute("data-applied", "true");
    expect(applied).toHaveTextContent("Subscriber discount applied");

    await fillDrawerDeliveryDetails(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "ORDER NOW" }));
    expect(readCheckoutDraft()?.promoCode).toBe("WELCOME59");
  });

  it("keeps the address card and order note out of the add-to-cart only drawer", async () => {
    installDesktopViewport(false);
    installMediaFetch();
    const user = userEvent.setup();
    renderPdp({ variantId: "red-small" });

    await user.click(screen.getByTestId("sticky-add-to-cart"));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByTestId("drawer-open-address")).toBeNull();
    expect(within(dialog).queryByTestId("drawer-need-help")).toBeNull();
    expect(within(dialog).queryByRole("textbox", { name: "Order note" })).toBeNull();
    expect(within(dialog).getByTestId("drawer-subscribe-offer")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Close options" }));
    await user.click(screen.getByRole("button", { name: "Choose product options" }));
    expect(within(screen.getByRole("dialog")).getByTestId("drawer-open-address")).toBeInTheDocument();
  });

  it("removes only an invalid variant param and returns to ordinary unselected state", async () => {
    navigation.search = new URLSearchParams("campaign=spring&variant=missing");
    window.history.replaceState(
      {},
      "",
      "/products/chair?campaign=spring&variant=missing",
    );
    renderPdp();

    await waitFor(() => expect(window.location.search).toBe("?campaign=spring"));
    expect(screen.getByTestId("add-to-cart")).toHaveTextContent("ADD TO CART");
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it.each([
    ["blue-small-disabled", product],
    [
      "blue-large",
      {
        ...product,
        variants: product.variants.map((variant) =>
          variant.id === "blue-large" && variant.sku
            ? { ...variant, sku: { ...variant.sku, price: null } }
            : variant,
        ),
      } satisfies Product,
    ],
  ])(
    "removes disabled or unpriced deep link %s without selecting a purchase SKU",
    async (variantId, item) => {
      navigation.search = new URLSearchParams(
        `campaign=spring&variant=${variantId}`,
      );
      window.history.replaceState(
        {},
        "",
        `/products/chair?campaign=spring&variant=${variantId}`,
      );
      renderPdp({ item, variantId });

      await waitFor(() => expect(window.location.search).toBe("?campaign=spring"));
      expect(screen.getByTestId("add-to-cart")).toHaveTextContent(
        "ADD TO CART",
      );
      expect(cart.addItem).not.toHaveBeenCalled();
    },
  );

  it("updates only variant via shallow history while preserving unrelated params", async () => {
    navigation.search = new URLSearchParams("campaign=spring");
    window.history.replaceState({}, "", "/products/chair?campaign=spring");
    const pushState = vi.spyOn(window.history, "pushState");
    const user = userEvent.setup();
    renderPdp();

    await user.click(screen.getByRole("button", { name: "Blue" }));
    await user.click(screen.getByRole("button", { name: "Large" }));

    await waitFor(() =>
      expect(pushState).toHaveBeenCalledWith(
        null,
        "",
        "/products/chair?campaign=spring&variant=blue-large",
      ),
    );
    expect(navigation.push).not.toHaveBeenCalled();
    expect(cart.addItem).not.toHaveBeenCalled();
  });

  it("uses the same provider state after rerender and remounts for a new deep-link identity", async () => {
    function Probe() {
      const { primaryDerived } = usePdpPurchase();
      return <output>{primaryDerived.resolvedVariant?.id ?? "none"}</output>;
    }
    function Harness() {
      const [variantId, setVariantId] = useState<string | null>(null);
      return (
        <>
          <button onClick={() => setVariantId("blue-large")}>Remount deep link</button>
          <PdpPurchaseProvider product={product} initialVariantId={variantId}>
            <ProductOptionSelector lineId="primary" />
            <Probe />
          </PdpPurchaseProvider>
        </>
      );
    }
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole("button", { name: "Red" }));
    expect(screen.getByText("none")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Small" }));
    expect(screen.getByText("red-small")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Remount deep link" }));
    expect(screen.getByText("blue-large")).toBeVisible();
  });
});

describe("scoped gallery integration", () => {
  it("replaces an LP override after selection, resets index, and closes the lightbox", async () => {
    installMediaFetch();
    const landingProduct = {
      ...product,
      images: [
        { ...sharedMedia.media[0], id: "lp-1", url: "/lp-1.jpg", altText: "LP one" },
        { ...sharedMedia.media[0], id: "lp-2", url: "/lp-2.jpg", altText: "LP two", sortOrder: 1 },
      ],
    };
    const user = userEvent.setup();
    renderPdp({ item: landingProduct, path: "/lp/chair-sale" });

    await user.click(screen.getByRole("button", { name: "View media 2" }));
    await user.click(screen.getByRole("button", { name: "Open media 2" }));
    expect(screen.getByRole("dialog", { name: "Product image gallery" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Blue" }));
    await user.click(screen.getByRole("button", { name: "Large" }));
    await waitFor(() =>
      expect(screen.getByRole("img", { name: "Blue chair one" })).toBeVisible(),
    );
    expect(screen.queryByRole("dialog", { name: "Product image gallery" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View media 1" })).toHaveClass("border-cta");
  });

  it("keeps fallback within the selected scope when scoped media fails", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    const user = userEvent.setup();
    renderPdp();

    await user.click(screen.getByRole("button", { name: "Blue" }));
    await user.click(screen.getByRole("button", { name: "Large" }));

    await waitFor(() =>
      expect(screen.getByRole("img", { name: "Blue fabric" })).toHaveAttribute(
        "src",
        "/blue-thumb.jpg",
      ),
    );
    expect(screen.queryByRole("img", { name: "Shared chair" })).not.toBeInTheDocument();
  });

  it("ignores a late response from a previous scope and deduplicates the current scope", async () => {
    let resolveRed!: (response: Response) => void;
    const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("red-small")) {
        return new Promise<Response>((resolve) => {
          resolveRed = resolve;
        });
      }
      if (url.includes("blue-large")) return Promise.resolve(jsonResponse(blueMedia));
      throw new Error(`Unexpected request: ${url}`);
    });
    const user = userEvent.setup();
    renderPdp();

    await user.click(screen.getByRole("button", { name: "Red" }));
    await user.click(screen.getByRole("button", { name: "Small" }));
    await user.click(screen.getByRole("button", { name: "Blue" }));
    await user.click(screen.getByRole("button", { name: "Large" }));
    await waitFor(() =>
      expect(screen.getByRole("img", { name: "Blue chair one" })).toBeVisible(),
    );
    resolveRed(jsonResponse(redMedia));
    await Promise.resolve();
    expect(screen.getByRole("img", { name: "Blue chair one" })).toBeVisible();
    expect(fetcher.mock.calls.filter(([input]) => String(input).includes("blue-large"))).toHaveLength(1);
  });

  it("retries the same scope after failure without leaking console or hydration errors", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    // The page now also mirrors Meta events, so fail only the product-scope
    // fetch (first attempt) instead of whichever fetch happens to run first.
    let scopeAttempts = 0;
    const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v1/storefront/products/")) {
        scopeAttempts += 1;
        if (scopeAttempts === 1) throw new Error("offline");
        return jsonResponse(blueMedia);
      }
      return jsonResponse({});
    });
    const user = userEvent.setup();
    renderPdp();

    const scopeFetches = () =>
      fetcher.mock.calls.filter(([url]) =>
        String(url).includes("/api/v1/storefront/products/"),
      );
    await user.click(screen.getByRole("button", { name: "Blue" }));
    await user.click(screen.getByRole("button", { name: "Large" }));
    await waitFor(() => expect(scopeFetches()).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: "Retry images" }));
    await waitFor(() =>
      expect(screen.getByRole("img", { name: "Blue chair one" })).toBeVisible(),
    );
    expect(scopeFetches()).toHaveLength(2);
    expect(
      consoleError.mock.calls.some((call) =>
        call.some((value) => /hydration|did not match|uncaught/i.test(String(value))),
      ),
    ).toBe(false);
  });
});

describe("browser history navigation", () => {
  it("does not re-push after browser Back and resets to the clean-URL default", async () => {
    installMediaFetch();
    navigation.search = new URLSearchParams("campaign=spring");
    window.history.replaceState({}, "", "/products/chair?campaign=spring");
    const pushState = vi.spyOn(window.history, "pushState");
    const user = userEvent.setup();
    renderPdp();

    await user.click(screen.getByRole("button", { name: "Blue" }));
    await user.click(screen.getByRole("button", { name: "Large" }));
    await waitFor(() =>
      expect(pushState).toHaveBeenCalledWith(
        null,
        "",
        "/products/chair?campaign=spring&variant=blue-large",
      ),
    );
    pushState.mockClear();

    window.history.back();
    await waitFor(() =>
      expect(window.location.search).toBe("?campaign=spring"),
    );

    expect(pushState).not.toHaveBeenCalled();
    expect(screen.getByTestId("add-to-cart")).toHaveTextContent(
      "ADD TO CART",
    );
    expect(screen.getAllByText("₱100.00")[0]).toBeVisible();

    // A genuine later selection still pushes; suppression must not stick.
    await user.click(screen.getByRole("button", { name: "Blue" }));
    await user.click(screen.getByRole("button", { name: "Large" }));
    await waitFor(() =>
      expect(pushState).toHaveBeenCalledWith(
        null,
        "",
        "/products/chair?campaign=spring&variant=blue-large",
      ),
    );
  });

  it("reconciles browser Forward to the popped variant without re-pushing and keeps it unconfirmed", async () => {
    installMediaFetch();
    navigation.search = new URLSearchParams("campaign=spring");
    window.history.replaceState({}, "", "/products/chair?campaign=spring");
    const pushState = vi.spyOn(window.history, "pushState");
    const user = userEvent.setup();
    renderPdp();

    await user.click(screen.getByRole("button", { name: "Blue" }));
    await user.click(screen.getByRole("button", { name: "Large" }));
    await waitFor(() =>
      expect(pushState).toHaveBeenCalledWith(
        null,
        "",
        "/products/chair?campaign=spring&variant=blue-large",
      ),
    );
    pushState.mockClear();

    window.history.back();
    await waitFor(() =>
      expect(window.location.search).toBe("?campaign=spring"),
    );
    expect(pushState).not.toHaveBeenCalled();

    window.history.forward();
    await waitFor(() =>
      expect(window.location.search).toBe(
        "?campaign=spring&variant=blue-large",
      ),
    );

    expect(pushState).not.toHaveBeenCalled();
    expect(screen.getAllByText("₱120.00")[0]).toBeVisible();
    expect(screen.getByTestId("add-to-cart")).toHaveTextContent(
      "ADD TO CART",
    );

    // A URL-restored selection stays unconfirmed; add-to-cart opens the
    // drawer pre-set to it instead of adding silently.
    await user.click(screen.getByTestId("add-to-cart"));
    expect(cart.openPicker).toHaveBeenCalledWith(product, {
      initialVariantId: "blue-large",
      initialQuantity: 1,
      intent: "ADD_TO_CART",
    });
    expect(cart.addItem).not.toHaveBeenCalled();
  });

  it("keeps a confirmed USER selection confirmed after a fragment-only popstate", async () => {
    installMediaFetch();
    navigation.search = new URLSearchParams("campaign=spring");
    window.history.replaceState({}, "", "/products/chair?campaign=spring");
    const pushState = vi.spyOn(window.history, "pushState");
    function Probe() {
      const { primaryLine } = usePdpPurchase();
      return (
        <output data-testid="source">
          {primaryLine.selectionSource}:
          {primaryLine.confirmedCombinationKey ?? "none"}
        </output>
      );
    }
    const user = userEvent.setup();
    render(
      <PdpPurchaseProvider product={product}>
        <PdpClient
          product={product}
          category={null}
          delivery={delivery}
        />
        <Probe />
      </PdpPurchaseProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Red" }));
    await user.click(screen.getByRole("button", { name: "Small" }));
    await waitFor(() => expect(pushState).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("source")).toHaveTextContent(
      "USER:color:red|size:small",
    );

    // Same-page anchor (e.g. #reviews): search unchanged, hash changes, and
    // the browser fires popstate for the fragment navigation.
    await act(async () => {
      window.history.pushState(
        null,
        "",
        "/products/chair?campaign=spring&variant=red-small#reviews",
      );
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(window.location.hash).toBe("#reviews");

    expect(screen.getByTestId("source")).toHaveTextContent(
      "USER:color:red|size:small",
    );
    await user.click(screen.getByTestId("add-to-cart"));
    expect(cart.openPicker).toHaveBeenCalledWith(product, {
      initialVariantId: "red-small",
      initialQuantity: 1,
      intent: "ADD_TO_CART",
    });
    expect(cart.addItem).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("dialog", { name: "Confirm your options" }),
    ).not.toBeInTheDocument();
  });

  it("still reconciles the URL after a no-op fragment pop from DEEP_LINK state", async () => {
    installMediaFetch();
    navigation.search = new URLSearchParams("variant=blue-large");
    window.history.replaceState(
      {},
      "",
      "/products/chair?variant=blue-large",
    );
    const pushState = vi.spyOn(window.history, "pushState");
    const user = userEvent.setup();
    renderPdp({ variantId: "blue-large" });

    // Fragment-only pop while DEEP_LINK state already matches the variant:
    // a stuck suppression must not swallow the next selection's URL effect.
    await act(async () => {
      window.history.pushState(
        null,
        "",
        "/products/chair?variant=blue-large#details",
      );
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(window.location.hash).toBe("#details");

    // Blue/Large -> Red keeps the compatible Large (red-large exists).
    await user.click(screen.getByRole("button", { name: "Red" }));
    await waitFor(() =>
      expect(pushState).toHaveBeenCalledWith(
        null,
        "",
        "/products/chair?variant=red-large",
      ),
    );

    await user.click(screen.getByRole("button", { name: "Small" }));
    await waitFor(() =>
      expect(pushState).toHaveBeenCalledWith(
        null,
        "",
        "/products/chair?variant=red-small",
      ),
    );
  });

  it("fires ViewContent once for the displayed SKU and option_select on changes", async () => {
    const user = userEvent.setup();
    renderPdp();

    // The displayed SKU at mount is the default display variant.
    await waitFor(() =>
      expect(tracking.track).toHaveBeenCalledWith(
        "ViewContent",
        expect.objectContaining({
          content_ids: ["sku-red-small"],
          content_type: "product",
          value: 100,
          currency: "PHP",
        }),
        expect.objectContaining({ eventID: expect.any(String) }),
      ),
    );

    await user.click(screen.getByRole("button", { name: "Blue" }));
    expect(tracking.trackCustom).toHaveBeenCalledWith(
      "option_select",
      expect.objectContaining({
        product_id: "product-1",
        option_kind: "COLOR",
        option_value_id: "blue",
        selection_source: "USER",
      }),
    );

    // Re-selecting the selected value is a no-op, not another option_select,
    // and an option change never re-fires ViewContent.
    await user.click(screen.getByRole("button", { name: "Blue" }));
    expect(tracking.track.mock.calls.map(([name]) => name)).toEqual([
      "ViewContent",
    ]);
    expect(tracking.trackCustom).toHaveBeenCalledTimes(1);
  });

  it("emits variant_confirm and AddToCart exactly once after a direct single-variant add", async () => {
    const single = {
      ...product,
      id: "single-product",
      variants: [product.variants[0]],
      options: product.options.map((option) => ({
        ...option,
        values: option.values.filter((value) =>
          product.variants[0].optionValueIds.includes(value.id),
        ),
      })),
      availableMediaScopes: { optionValueIds: [], variantIds: [] },
    };
    const user = userEvent.setup();
    renderPdp({ item: single });

    await user.click(screen.getByTestId("add-to-cart"));

    await waitFor(() => expect(cart.addItem).toHaveBeenCalledTimes(1));
    expect(cart.addItem).toHaveBeenCalledWith({
      skuId: "sku-red-small",
      quantity: 1,
    });
    expect(tracking.track.mock.calls.map(([name]) => name)).toEqual([
      "ViewContent",
      "AddToCart",
    ]);
    expect(tracking.track).toHaveBeenCalledWith(
      "AddToCart",
      expect.objectContaining({
        content_ids: ["sku-red-small"],
        contents: [{ id: "sku-red-small", quantity: 1 }],
        value: 100,
        currency: "PHP",
      }),
      expect.objectContaining({ eventID: expect.any(String) }),
    );
    expect(tracking.trackCustom.mock.calls.map(([name]) => name)).toEqual([
      "variant_confirm",
    ]);
    expect(tracking.trackCustom).toHaveBeenCalledWith(
      "variant_confirm",
      expect.objectContaining({
        product_id: "single-product",
        variant_id: "red-small",
        sku_id: "sku-red-small",
        source: "PDP",
      }),
    );
  });
});

describe("mobile PDP purchase layout", () => {
  it.each(["SHARED", "VARIANT"] as const)("uses the first shared video instead of the initial %s gallery", async (scope) => {
    installDesktopViewport(false);
    const gallery = installGalleryObserver();
    const later = { id: "shared-later", url: "/shared-later.mp4", type: "VIDEO" as const, altText: null, sortOrder: 8 };
    const first = { ...later, id: "shared-first", url: "/shared-first.mp4", sortOrder: 2 };
    const item: Product = {
      ...product,
      images: [...product.images, later, first],
      availableMediaScopes: { optionValueIds: [], variantIds: [] },
      initialMediaSet: {
        ...sharedMedia,
        resolvedScope: scope,
        scopeId: scope === "VARIANT" ? "red-small" : undefined,
        media: scope === "VARIANT" ? [{ ...first, id: "variant-video", url: "/variant-only.mp4" }] : sharedMedia.media,
      },
    };
    renderPdp({ item, variantId: "red-small" });
    gallery.leave();

    const player = await screen.findByTestId("pdp-floating-video");
    expect(player.querySelector("video")).toHaveAttribute("src", "/shared-first.mp4");
  });

  it("does not promote a variant-only video into the product-wide floating player", async () => {
    installDesktopViewport(false);
    const gallery = installGalleryObserver();
    renderPdp({ item: {
      ...product,
      availableMediaScopes: { optionValueIds: [], variantIds: [] },
      initialMediaSet: {
        ...sharedMedia, resolvedScope: "VARIANT", scopeId: "red-small",
        media: [{ id: "variant-video", url: "/variant-only.mp4", type: "VIDEO", altText: null, sortOrder: 0 }],
      },
    }, variantId: "red-small" });
    gallery.leave();
    expect(screen.queryByTestId("pdp-floating-video")).toBeNull();
  });

  it.each([
    ["sticky-add-to-cart", "ADD TO CART", "ORDER NOW"],
    ["sticky-order-now", "ORDER NOW", "ADD TO CART"],
  ])("keeps only the requested action when opened through %s", async (trigger, expected, absent) => {
    installDesktopViewport(false);
    installMediaFetch();
    const user = userEvent.setup();
    renderPdp({ variantId: "red-small" });

    await user.click(screen.getByTestId(trigger));
    if (trigger === "sticky-order-now") {
      const addressDialog = await screen.findByRole("dialog", { name: "New Address" });
      await user.click(within(addressDialog).getByRole("button", { name: "Cancel" }));
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "New Address" })).not.toBeInTheDocument(),
      );
    }
    const dialog = screen.getByRole("dialog", { name: product.name });
    expect(within(dialog).getByRole("button", { name: expected })).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: absent })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Close options" }));
    await user.click(screen.getByRole("button", { name: "Choose product options" }));
    const allOptions = screen.getByRole("dialog", { name: product.name });
    expect(within(allOptions).getByRole("button", { name: "ADD TO CART" })).toBeInTheDocument();
    expect(within(allOptions).getByRole("button", { name: "ORDER NOW" })).toBeInTheDocument();
    expect(cart.addItem).not.toHaveBeenCalled();
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("keeps the compare-at price and supplied sold marker but omits the mobile discount badge", async () => {
    installDesktopViewport(false);
    installMediaFetch();
    const user = userEvent.setup();
    const discounted = { ...product, variants: product.variants.map(variant => ({
      ...variant, sku: { ...variant.sku!, compareAtPrice: 200 },
    })) };
    renderPdp({ item: discounted, variantId: "red-small" });

    const info = screen.getByTestId("pdp-mobile-info");
    expect(within(info).getByTestId("price")).toHaveTextContent("₱100.00");
    expect(within(info).getByText("500+ sold")).toBeInTheDocument();
    expect(within(info).getByText("₱200.00")).toHaveClass("line-through");
    expect(within(info).queryByText(/% OFF/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Choose product options" }));
    const dialog = screen.getByRole("dialog");
    const summary = within(dialog).getByTestId("drawer-summary");
    expect(within(summary).getByTestId("price")).toHaveTextContent("₱100.00");
    expect(within(summary).getByText("500+ sold")).toBeInTheDocument();
    expect(within(summary).getByText("₱200.00")).toHaveClass("line-through");
    expect(within(summary).getByText("Save 50%")).toBeInTheDocument();
    expect(within(dialog).queryByText(/% OFF/)).toBeNull();
  });

  it("always prices the mobile current price red, while the sold count reds only inside a live campaign card", async () => {
    installDesktopViewport(false);
    installMediaFetch();
    const discounted = { ...product, variants: product.variants.map(variant => ({
      ...variant, sku: { ...variant.sku!, compareAtPrice: 200 },
    })) };
    const campaign = renderPdp({ item: { ...discounted, pdpBannerEnabled: true, pdpBannerText: "11.11 LIMITED-TIME SALE" }, variantId: "red-small" });
    const info = screen.getByTestId("pdp-mobile-info");
    expect(within(info).getByTestId("price")).toHaveClass("text-sale");
    expect(within(info).getByText("500+ sold")).toHaveAttribute("data-sale", "true");
    campaign.unmount();

    // The product page prices in the sale red with or without a campaign;
    // only the sold count stays tied to the campaign framing.
    renderPdp({ item: discounted, variantId: "red-small" });
    const plain = screen.getByTestId("pdp-mobile-info");
    expect(within(plain).getByTestId("price")).toHaveClass("text-sale");
    expect(within(plain).getByText("500+ sold")).not.toHaveAttribute("data-sale");
  });

  it("leaves purchase actions only in the fixed bar instead of repeating them below the summary", () => {
    installDesktopViewport(false);
    renderPdp();
    expect(screen.queryByRole("group", { name: "Quick purchase" })).toBeNull();
    expect(screen.queryByTestId("mobile-inline-add")).toBeNull();
    expect(screen.queryByTestId("mobile-inline-order")).toBeNull();
    expect(screen.queryByTestId("pdp-buy-row")).toBeNull();
    const sticky = screen.getByTestId("sticky-buy");
    expect(within(sticky).getByRole("button", { name: "ADD TO CART" })).toBeInTheDocument();
    expect(within(sticky).getByRole("button", { name: "ORDER NOW" })).toBeInTheDocument();
  });

  it("omits the Select options title while keeping the full product name as the dialog label", async () => {
    installDesktopViewport(false);
    installMediaFetch();
    const user = userEvent.setup();
    renderPdp({ item: { ...product, name: "Foldable Desk with Wood-Grain Top" } });
    await user.click(screen.getByRole("button", { name: "Choose product options" }));

    const dialog = screen.getByRole("dialog", { name: "Foldable Desk with Wood-Grain Top" });
    expect(within(dialog).queryByRole("heading", { name: "Select options" })).toBeNull();
    expect(within(dialog).getByTestId("drawer-need-help")).toHaveTextContent("09293714113");
    expect(within(dialog).getByTestId("drawer-open-address")).toBeInTheDocument();
    expect(within(dialog).getByText("Style · 3 options")).toBeInTheDocument();
  });

  it("drops the phone drawer when the viewport becomes desktop instead of reviving it later", async () => {
    const resize = installDesktopViewport(false);
    installMediaFetch();
    const user = userEvent.setup();
    renderPdp();

    await user.click(screen.getByRole("button", { name: "Choose product options" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    act(() => resize(true));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    act(() => resize(false));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("opens All into a shared-state drawer and keeps the chosen variant after closing", async () => {
    installDesktopViewport(false);
    installMediaFetch();
    const user = userEvent.setup();
    renderPdp();

    await user.click(screen.getByRole("button", { name: "Choose product options" }));
    const dialog = screen.getByRole("dialog");
    expect(screen.queryByTestId("sticky-buy")).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Blue / Large" }));
    expect(within(dialog).getByTestId("drawer-summary")).toHaveTextContent("₱120.00");
    await user.click(within(dialog).getByRole("button", { name: "Close options" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByTestId("sticky-buy")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Blue" })).toHaveAttribute("aria-pressed", "true");
    expect(cart.addItem).not.toHaveBeenCalled();
  });

  it("keeps quantity and add confirmation in the drawer without a duplicate inline row", async () => {
    installDesktopViewport(false);
    installMediaFetch();
    const user = userEvent.setup();
    renderPdp({ variantId: "red-small" });
    expect(screen.queryByTestId("pdp-buy-row")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("sticky-add-to-cart"));
    const dialog = screen.getByRole("dialog");
    const addButton = within(dialog).getByRole("button", { name: "ADD TO CART" });
    expect(addButton).toHaveClass("bg-cta", "text-cta-foreground");
    expect(addButton).not.toHaveClass("bg-transparent");
    await user.click(within(dialog).getByRole("button", { name: "Increase Red / Small quantity" }));
    await user.click(addButton);
    await waitFor(() => expect(cart.addItem).toHaveBeenCalledWith(
      { skuId: "sku-red-small", quantity: 2 },
      expect.anything(),
    ));
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("lets every style carry its own quantity and follows the active row's option thumbnail in the summary", async () => {
    installDesktopViewport(false);
    installMediaFetch();
    const user = userEvent.setup();
    renderPdp({ variantId: "red-small" });

    await user.click(screen.getByRole("button", { name: "Choose product options" }));
    const dialog = screen.getByRole("dialog");
    const summary = within(dialog).getByTestId("drawer-summary");
    expect(within(summary).getByTestId("price")).toHaveTextContent("₱100.00");
    expect(within(summary).getByText("₱130.00")).toBeInTheDocument();
    expect(within(summary).getByText("Save 23%")).toBeInTheDocument();
    expect(within(summary).getByRole("img", { name: "Red fabric" })).toHaveAttribute(
      "src",
      expect.stringContaining("red-thumb.jpg"),
    );
    expect(within(dialog).getByTestId("variant-qty-red-small")).toHaveTextContent("1");
    expect(within(dialog).getByTestId("variant-qty-blue-large")).toHaveTextContent("0");

    await user.click(within(dialog).getByRole("button", { name: "Blue / Large" }));
    expect(within(dialog).getByRole("button", { name: "Blue / Large" })).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).getByTestId("variant-qty-red-small")).toHaveTextContent("1");
    expect(within(dialog).getByTestId("variant-qty-blue-large")).toHaveTextContent("1");
    const updatedSummary = within(dialog).getByTestId("drawer-summary");
    expect(within(updatedSummary).getByTestId("price")).toHaveTextContent("₱120.00");
    expect(within(updatedSummary).queryByText("Save 23%")).toBeNull();
    expect(within(updatedSummary).getByRole("img", { name: "Blue fabric" })).toHaveAttribute(
      "src",
      expect.stringContaining("blue-thumb.jpg"),
    );

    await user.click(within(dialog).getByRole("button", { name: "Increase Blue / Large quantity" }));
    expect(within(dialog).getByTestId("variant-qty-blue-large")).toHaveTextContent("2");
    expect(within(dialog).getByTestId("drawer-total")).toHaveTextContent("Total · 3 items");
    expect(within(dialog).getByTestId("drawer-total")).toHaveTextContent("₱340.00");

    await user.click(within(dialog).getByRole("button", { name: "ADD TO CART" }));
    await waitFor(() => expect(cart.addItem).toHaveBeenCalledTimes(2));
    expect(cart.addItem).toHaveBeenNthCalledWith(
      1,
      { skuId: "sku-red-small", quantity: 1 },
      { openDrawer: false },
    );
    expect(cart.addItem).toHaveBeenNthCalledWith(
      2,
      { skuId: "sku-blue-large", quantity: 2 },
      { openDrawer: true },
    );
  });

  it("writes every style quantity into the PDP_INLINE order draft and tracks the combined checkout", async () => {
    installDesktopViewport(false);
    installMediaFetch();
    const user = userEvent.setup();
    renderPdp({ variantId: "red-small" });

    await user.click(screen.getByRole("button", { name: "Choose product options" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Increase Blue / Large quantity" }));
    await user.click(within(dialog).getByRole("button", { name: "Increase Blue / Large quantity" }));
    await fillDrawerDeliveryDetails(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "ORDER NOW" }));

    await waitFor(() =>
      expect(navigation.push).toHaveBeenCalledWith("/checkout/confirm"),
    );
    expect(readCheckoutDraft()?.selection).toMatchObject({
      kind: "PDP_INLINE",
      productSlug: "chair",
      items: [
        { skuId: "sku-red-small", quantity: 1 },
        { skuId: "sku-blue-large", quantity: 2 },
      ],
    });
    expect(tracking.track).toHaveBeenCalledWith(
      "InitiateCheckout",
      expect.objectContaining({
        content_ids: ["sku-red-small", "sku-blue-large"],
        value: 340,
        currency: "PHP",
      }),
      expect.objectContaining({ eventID: expect.any(String) }),
    );
    expect(tracking.trackCustom).toHaveBeenCalledWith(
      "variant_confirm",
      expect.objectContaining({ sku_id: "sku-red-small", source: "PDP" }),
    );
    expect(tracking.trackCustom).toHaveBeenCalledWith(
      "variant_confirm",
      expect.objectContaining({ sku_id: "sku-blue-large", source: "PDP" }),
    );
  });

  it("opens the selected option's thumbnail full screen from the summary thumbnail with zoom", async () => {
    installDesktopViewport(false);
    installMediaFetch();
    const user = userEvent.setup();
    renderPdp({ variantId: "blue-large" });

    await user.click(screen.getByRole("button", { name: "Choose product options" }));
    const dialog = screen.getByRole("dialog");
    const summary = within(dialog).getByTestId("drawer-summary");
    expect(within(summary).getByRole("img", { name: "Blue fabric" })).toHaveAttribute(
      "src",
      expect.stringContaining("blue-thumb.jpg"),
    );
    expect(within(dialog).queryByRole("img", { name: "Blue chair one" })).toBeNull();

    await user.click(
      within(dialog).getByRole("button", { name: "View larger image of Blue / Large" }),
    );
    const viewer = screen.getByRole("dialog", { name: "Chair images" });
    expect(within(viewer).getByText("1 / 1")).toBeInTheDocument();
    expect(within(viewer).getByRole("img", { name: "Blue fabric" })).toBeVisible();
    expect(within(viewer).queryByRole("button", { name: "Next image" })).toBeNull();
    expect(within(viewer).queryByText("Swipe to browse")).toBeNull();
    expect(within(viewer).getByTestId("variant-gallery-zoom")).toHaveTextContent("100%");
    await user.click(within(viewer).getByRole("button", { name: "Zoom in" }));
    expect(within(viewer).getByTestId("variant-gallery-zoom")).toHaveTextContent("150%");

    await user.click(within(viewer).getByRole("button", { name: "Close image gallery" }));
    expect(screen.queryByRole("dialog", { name: "Chair images" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Chair" })).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Red / Small" }));
    await waitFor(() =>
      expect(
        within(within(dialog).getByTestId("drawer-summary")).getByRole("img", { name: "Red fabric" }),
      ).toHaveAttribute("src", expect.stringContaining("red-thumb.jpg")),
    );
    await user.click(
      within(dialog).getByRole("button", { name: "View larger image of Red / Small" }),
    );
    const redViewer = screen.getByRole("dialog", { name: "Chair images" });
    expect(within(redViewer).getByText("1 / 1")).toBeInTheDocument();
    expect(within(redViewer).getByRole("img", { name: "Red fabric" })).toBeVisible();
  });

  it("uses each combination's own thumbnail before a shared option thumbnail", async () => {
    installDesktopViewport(false);
    installMediaFetch();
    const user = userEvent.setup();
    const comboThumbs = structuredClone(product);
    comboThumbs.variants.find((variant) => variant.id === "red-small")!.thumbnail = {
      type: "IMAGE",
      url: "/red-small-combo.jpg",
      altText: "Red small combo",
    };
    comboThumbs.variants.find((variant) => variant.id === "blue-large")!.thumbnail = {
      type: "IMAGE",
      url: "/blue-large-combo.jpg",
      altText: null,
    };
    renderPdp({ item: comboThumbs, variantId: "red-small" });

    await user.click(screen.getByRole("button", { name: "Choose product options" }));
    const dialog = screen.getByRole("dialog");
    const summary = within(dialog).getByTestId("drawer-summary");
    expect(within(summary).getByRole("img", { name: "Red small combo" })).toHaveAttribute(
      "src",
      expect.stringContaining("red-small-combo.jpg"),
    );
    expect(within(summary).queryByRole("img", { name: "Red fabric" })).toBeNull();

    await user.click(
      within(dialog).getByRole("button", { name: "View larger image of Red / Small" }),
    );
    let viewer = screen.getByRole("dialog", { name: "Chair images" });
    expect(within(viewer).getByText("1 / 1")).toBeInTheDocument();
    expect(within(viewer).getByRole("img", { name: "Red small combo" })).toBeVisible();
    await user.click(within(viewer).getByRole("button", { name: "Close image gallery" }));

    await user.click(within(dialog).getByRole("button", { name: "Blue / Large" }));
    await waitFor(() =>
      expect(
        within(within(dialog).getByTestId("drawer-summary")).getByRole("img", { name: "Blue / Large" }),
      ).toHaveAttribute("src", expect.stringContaining("blue-large-combo.jpg")),
    );
    await user.click(
      within(dialog).getByRole("button", { name: "View larger image of Blue / Large" }),
    );
    viewer = screen.getByRole("dialog", { name: "Chair images" });
    expect(within(viewer).getByText("1 / 1")).toBeInTheDocument();
    expect(within(viewer).getByRole("img", { name: "Blue / Large" })).toBeVisible();
    await user.click(within(viewer).getByRole("button", { name: "Close image gallery" }));

    await user.click(within(dialog).getByRole("button", { name: "Red / Large" }));
    await waitFor(() =>
      expect(
        within(within(dialog).getByTestId("drawer-summary")).getByRole("img", { name: "Red fabric" }),
      ).toHaveAttribute("src", expect.stringContaining("red-thumb.jpg")),
    );
  });

  it("falls back to product gallery images when the active style has no option thumbnail", async () => {
    installDesktopViewport(false);
    installMediaFetch();
    const user = userEvent.setup();
    const noOptionThumbnails = structuredClone(product);
    for (const option of noOptionThumbnails.options) {
      for (const value of option.values) {
        value.thumbnailUrl = null;
        value.thumbnailAlt = null;
      }
    }
    noOptionThumbnails.initialMediaSet = blueMedia;
    renderPdp({ item: noOptionThumbnails, variantId: "blue-large" });

    await user.click(screen.getByRole("button", { name: "Choose product options" }));
    const dialog = screen.getByRole("dialog");
    await waitFor(() =>
      expect(
        within(within(dialog).getByTestId("drawer-summary")).getByRole("img", { name: "Blue chair one" }),
      ).toHaveAttribute("src", expect.stringContaining("blue-1.jpg")),
    );

    await user.click(
      within(dialog).getByRole("button", { name: "View larger image of Blue / Large" }),
    );
    const viewer = screen.getByRole("dialog", { name: "Chair images" });
    expect(within(viewer).getByText("1 / 2")).toBeInTheDocument();
    await user.click(within(viewer).getByRole("button", { name: "Next image" }));
    expect(within(viewer).getByText("2 / 2")).toBeInTheDocument();
    expect(within(viewer).getByRole("img", { name: "Blue chair two" })).toBeVisible();
  });

  it("marks out-of-stock rows and keeps their quantity stepper unavailable", async () => {
    installDesktopViewport(false);
    installMediaFetch();
    const user = userEvent.setup();
    renderPdp({ variantId: "red-small" });

    await user.click(screen.getByRole("button", { name: "Choose product options" }));
    const dialog = screen.getByRole("dialog");
    const row = within(dialog).getByRole("button", { name: "Red / Large" }).closest("[data-out-of-stock]");
    expect(row).toHaveAttribute("data-out-of-stock", "true");
    expect(within(dialog).getByRole("button", { name: "Increase Red / Large quantity" })).toBeDisabled();
    expect(within(dialog).getByText("Out of stock")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Red / Large" }));
    const summary = within(dialog).getByTestId("drawer-summary");
    expect(within(summary).getByTestId("price")).toHaveTextContent("₱110.00");
    expect(within(summary).getByText("Out of stock")).toBeInTheDocument();
  });

  it("freezes the drawer options while an add is being submitted", async () => {
    installDesktopViewport(false);
    installMediaFetch();
    let finish!: () => void;
    cart.addItem.mockImplementation(
      () => new Promise<void>((resolve) => { finish = resolve; }),
    );
    const user = userEvent.setup();
    renderPdp({ variantId: "red-small" });

    await user.click(screen.getByTestId("sticky-add-to-cart"));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "ADD TO CART" }));

    // The request already points at the red SKU; switching to Blue mid-flight
    // would desync the cart line from what is on screen.
    const blue = within(dialog).getByRole("button", { name: "Blue / Large" });
    expect(blue).toBeDisabled();
    await user.click(blue);
    expect(blue).not.toHaveAttribute("aria-pressed", "true");

    finish();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("leaves no empty support-slot gap in a landing-page purchase layout", () => {
    // The landing page keeps the floating support bubble: it has no page
    // marker, so the bar must not reserve a slot that nothing will fill.
    installDesktopViewport(false);
    renderPdp({ item: product, purchaseOnly: true, path: "/lp/campaign" });

    expect(document.getElementById("pdp-support-slot")).toBeNull();
  });

  it("puts the price above the title and groups both service rows with it", () => {
    installDesktopViewport(false);
    renderPdp();

    const info = screen.getByTestId("pdp-mobile-info");
    const heading = within(info).getByRole("heading", { level: 1 });
    const price = within(info).getByTestId("pdp-mobile-price");
    // Taobao-style reading order: the price leads, then the product name.
    expect(
      price.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    const shipping = within(info).getByRole("link", { name: /Free Shipping/ });
    const returns = within(info).getByRole("link", { name: /7-Day Return/ });
    expect(heading.parentElement).toContainElement(shipping);
    expect(heading.parentElement).toContainElement(returns);
  });

  it("leaves specifications and the size guide out of the upper mobile information block", () => {
    installDesktopViewport(false);
    renderPdp({
      item: { ...product, materials: "MDF Desktop + Steel Frame", width: 80, depth: 40, height: null },
    });

    const info = screen.getByTestId("pdp-mobile-info");
    expect(within(info).queryByRole("region", { name: "Product information" })).toBeNull();
    expect(within(info).queryByRole("button", { name: /Size guide/i })).toBeNull();
    expect(within(info).queryByText("Available colors")).toBeNull();
    expect(within(info).queryByText("Materials")).toBeNull();
    expect(within(info).queryByText("Dimensions")).toBeNull();
  });
});

describe("PDP restock alert", () => {
  it("drops the separate out-of-stock card and its contact link", () => {
    const outOfStock: Product = {
      ...product,
      variants: product.variants.map((variant) =>
        variant.id === "red-small" && variant.sku
          ? { ...variant, sku: { ...variant.sku, availableInventory: 0 } }
          : variant,
      ),
    };
    renderPdp({ item: outOfStock, variantId: "red-small" });

    // The purchase area keeps one action and no wall of small print.
    expect(screen.queryByText("Currently out of stock")).not.toBeInTheDocument();
    expect(screen.queryByText("Contact us to order")).not.toBeInTheDocument();
    expect(screen.queryByTestId("oos-contact")).not.toBeInTheDocument();
    expect(screen.getByTestId("notify-me")).toBeInTheDocument();
  });

  it("keeps the item in the cart when the shopper registers a restock alert", async () => {
    const outOfStock: Product = {
      ...product,
      variants: product.variants.map((variant) =>
        variant.id === "red-small" && variant.sku
          ? { ...variant, sku: { ...variant.sku, availableInventory: 0 } }
          : variant,
      ),
    };
    const submit = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const user = userEvent.setup();
    renderPdp({ item: outOfStock, variantId: "red-small" });

    await user.click(screen.getByTestId("notify-me"));
    await user.type(
      screen.getByRole("textbox", { name: "Email address" }),
      "shopper@example.com",
    );
    await user.click(screen.getByRole("button", { name: "Notify me" }));

    expect(await screen.findByTestId("storefront-toast")).toHaveTextContent(
      "We’ll notify you when it’s back in stock.",
    );
    expect(submit).toHaveBeenCalledWith(
      "/api/v1/storefront/back-in-stock",
      expect.objectContaining({
        body: JSON.stringify({
          email: "shopper@example.com",
          skuId: "sku-red-small",
        }),
      }),
    );
    // The alert and the saved cart line are one action.
    expect(cart.addItem).toHaveBeenCalledTimes(1);
    expect(cart.addItem).toHaveBeenCalledWith(
      { skuId: "sku-red-small", quantity: 1 },
      { openDrawer: false, silent: true },
    );
  });
});
