import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CartItem, CartSummary, Product } from "@/lib/api";
import { installDesktopViewport } from "@/test/desktop-viewport";
import { CartProvider } from "./CartContext";
import { CartDrawer } from "./CartDrawer";
import { CartView } from "./CartView";

/**
 * Cart page contract tests:
 * - lines wear the enriched summary's structured option values, SKU,
 *   quantity badge, and thumbnail (IMAGE or VIDEO) — no product-by-slug image
 *   recovery;
 * - each variant is its own product card with its own title/thumbnail and a
 *   checkbox placed before the product, plus an "Add another variant" entry;
 * - clicking a variant pill opens the Add to Cart picker prefilled with the
 *   line's variant + quantity (QuickAddView in the desktop drawer; the PDP
 *   phone bottom sheet on mobile), and Confirm replaces the line with one PATCH;
 * - "Add another variant" opens the same picker in add mode and closes back
 *   to the cart with the updated lines.
 */

const apiMock = vi.hoisted(() => ({
  getCart: vi.fn(),
  addToCart: vi.fn(),
  updateCartItem: vi.fn(),
  removeCartItem: vi.fn(),
  replaceCartItem: vi.fn(),
  getCollectionProducts: vi.fn(),
  getProducts: vi.fn(),
  getProductBySlug: vi.fn(),
  getPaymentMethods: vi.fn(),
}));
const cartStorageMock = vi.hoisted(() => ({
  get: vi.fn(() => "cart-1"),
  set: vi.fn(),
}));
const productCacheMock = vi.hoisted(() => ({ fetchProduct: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
  }),
  usePathname: () => "/cart",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/api", () => ({
  api: apiMock,
  cartStorage: cartStorageMock,
}));
// The module-level productCache would otherwise leak warm entries between
// tests (the recommendations hook legitimately fetches line products for
// categoryId ranking), making the "no product fetch" assertion
// order-dependent. Mocking the cache isolates every test: fetchProduct
// resolves here without touching the API client, so the
// getProductBySlug assertion measures cart rendering deterministically.
vi.mock("@/lib/productCache", () => ({
  fetchProduct: productCacheMock.fetchProduct,
}));

const cover = {
  id: "cover",
  url: "/cover.jpg",
  type: "IMAGE" as const,
  altText: "Cover",
  sortOrder: 0,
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
        { id: "small", label: "Small", position: 0, swatchHex: null, thumbnailUrl: null, thumbnailAlt: null },
        { id: "large", label: "Large", position: 1, swatchHex: null, thumbnailUrl: null, thumbnailAlt: null },
      ],
    },
  ],
  defaultDisplayVariantId: "red-small",
  effectiveCoverMedia: cover,
  images: [],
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
        availableInventory: 5,
      },
    },
  ],
};

function item(overrides: Partial<CartItem> = {}): CartItem {
  return {
    itemId: "item-1",
    skuId: "sku-red-small",
    skuCode: "RED-SMALL",
    productName: "Chair",
    productSlug: "chair",
    variantName: "Red / Small",
    quantity: 1,
    unitPrice: 100,
    compareAtPrice: 130,
    lineTotal: 100,
    availableInventory: 4,
    unavailable: false,
    optionValues: [
      { optionId: "color", optionName: "Color", optionValueId: "red", label: "Red" },
      { optionId: "size", optionName: "Size", optionValueId: "small", label: "Small" },
    ],
    thumbnail: {
      url: "/red-thumb.jpg",
      type: "IMAGE",
      altText: "Red chair",
      resolvedScope: "OPTION_VALUE",
    },
    ...overrides,
  };
}

function blueLargeItem(overrides: Partial<CartItem> = {}): CartItem {
  return item({
    itemId: "item-2",
    skuId: "sku-blue-large",
    skuCode: "BLUE-LARGE",
    variantName: "Blue / Large",
    unitPrice: 120,
    compareAtPrice: null,
    lineTotal: 120,
    availableInventory: 5,
    optionValues: [
      { optionId: "color", optionName: "Color", optionValueId: "blue", label: "Blue" },
      { optionId: "size", optionName: "Size", optionValueId: "large", label: "Large" },
    ],
    thumbnail: {
      url: "/blue-thumb.jpg",
      type: "IMAGE",
      altText: "Blue chair",
      resolvedScope: "OPTION_VALUE",
    },
    ...overrides,
  });
}

function summary(items: CartItem[]): CartSummary {
  return {
    cartId: "cart-1",
    expiresAt: "2026-12-31T00:00:00.000Z",
    items,
    subtotal: items.reduce((sum, line) => sum + line.lineTotal, 0),
    discount: 0,
    shipping: 0,
    total: items.reduce((sum, line) => sum + line.lineTotal, 0),
  };
}

function renderCart() {
  return render(
    <CartProvider>
      <CartView />
      <CartDrawer />
    </CartProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  apiMock.getCart.mockResolvedValue(summary([item()]));
  apiMock.addToCart.mockResolvedValue(summary([item()]));
  apiMock.updateCartItem.mockResolvedValue(summary([item()]));
  apiMock.removeCartItem.mockResolvedValue(summary([]));
  apiMock.replaceCartItem.mockResolvedValue(summary([item()]));
  apiMock.getCollectionProducts.mockResolvedValue({ items: [], total: 0 });
  apiMock.getProducts.mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    pageSize: 24,
  });
  apiMock.getProductBySlug.mockResolvedValue(product);
  apiMock.getPaymentMethods.mockResolvedValue({ methods: [], codEnabled: false });
  productCacheMock.fetchProduct.mockResolvedValue(product);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CartView structured lines", () => {
  it("shows structured Color/Size values, the SKU, and the quantity badge", async () => {
    apiMock.getCart.mockResolvedValue(
      summary([item({ quantity: 2, lineTotal: 200 })]),
    );
    renderCart();

    expect(await screen.findByText("Chair")).toBeInTheDocument();
    expect(screen.getByTestId("line-options-item-1")).toHaveTextContent(
      "Color: Red · Size: Small · SKU: RED-SMALL",
    );
    expect(screen.getByTestId("line-quantity-item-1")).toHaveTextContent("×2");
    expect(
      screen.getByRole("button", {
        name: "Change options for Chair: Color: Red · Size: Small, quantity 2",
      }),
    ).toBeInTheDocument();
    // Quantity editing lives inside the picker now, not inline in cart rows.
    expect(screen.queryByLabelText("Quantity")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Increase quantity" }),
    ).not.toBeInTheDocument();
  });

  it("renders same-product variants as separate product cards with the checkbox before the product", async () => {
    apiMock.getCart.mockResolvedValue(
      summary([
        item(),
        blueLargeItem(),
        item({
          itemId: "item-3",
          skuId: "sku-desk-red-small",
          skuCode: "DESK-RED-SMALL",
          productName: "Desk",
          productSlug: "desk",
          thumbnail: {
            url: "/desk.jpg",
            type: "IMAGE",
            altText: "Desk",
            resolvedScope: "VARIANT",
          },
        }),
      ]),
    );
    renderCart();

    await screen.findByTestId("cart-line-item-1");
    // No product-group wrapper: every variant is its own card/row.
    expect(screen.queryByTestId(/^cart-group-/)).not.toBeInTheDocument();
    const lines = screen.getAllByTestId(/^cart-line-/);
    expect(lines).toHaveLength(3);

    const first = screen.getByTestId("cart-line-item-1");
    const second = screen.getByTestId("cart-line-item-2");
    const firstCheckbox = within(first).getByRole("checkbox");
    const firstThumb = first.querySelector("img");
    expect(firstThumb).not.toBeNull();
    // DOM order matches the visual order: checkbox -> product thumbnail/title.
    expect(
      firstCheckbox.compareDocumentPosition(firstThumb!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(first).getByTestId("add-another-item-1")).toHaveTextContent(
      "Add another variant",
    );
    expect(within(first).getByTestId("line-options-item-1")).toHaveTextContent(
      "Color: Red · Size: Small · SKU: RED-SMALL",
    );
    expect(within(first).getByTestId("line-quantity-item-1")).toHaveTextContent("×1");
    expect(within(second).getByTestId("add-another-item-2")).toBeInTheDocument();
    expect(within(second).getByTestId("line-quantity-item-2")).toHaveTextContent("×1");
    expect(within(second).getByTestId("line-options-item-2")).toHaveTextContent(
      "Color: Blue · Size: Large · SKU: BLUE-LARGE",
    );
    // Each card carries its own product thumbnail.
    expect(second.querySelector('img[src="/blue-thumb.jpg"]')).not.toBeNull();
  });

  it("renders compact flat product rows with Free Shipping and hides the order summary on phones", async () => {
    renderCart();

    await screen.findByText("Chair");
    const row = screen.getByTestId("cart-line-item-1");
    expect(row).toHaveClass("border-b", "py-4");
    expect(row).not.toHaveClass("rounded-lg", "bg-card");
    expect(screen.getByTestId("line-shipping-item-1")).toHaveTextContent("Free Shipping");
    expect(screen.getByTestId("line-compare-item-1")).toHaveTextContent("₱130.00");
    expect(screen.getByTestId("mobile-checkout")).toBeInTheDocument();
    const orderSummary = screen.getByRole("heading", { name: "Order Summary" }).closest("aside")!;
    expect(orderSummary).toHaveClass("hidden", "lg:block");
  });

  it("falls back to variantName for legacy lines without option values", async () => {
    apiMock.getCart.mockResolvedValue(
      summary([item({ optionValues: [] })]),
    );
    renderCart();

    expect(await screen.findByTestId("line-options-item-1")).toHaveTextContent(
      "Red / Small · SKU: RED-SMALL",
    );
  });

  it("renders the enriched IMAGE thumbnail without fetching the product for images", async () => {
    renderCart();

    await screen.findByText("Chair");
    const image = document.querySelector('img[src="/red-thumb.jpg"]');
    expect(image).not.toBeNull();
    expect(apiMock.getProductBySlug).not.toHaveBeenCalled();
  });

  it("renders a VIDEO thumbnail as a muted video element", async () => {
    apiMock.getCart.mockResolvedValue(
      summary([
        item({
          thumbnail: {
            url: "/red-clip.mp4",
            type: "VIDEO",
            altText: "Red chair clip",
            resolvedScope: "VARIANT",
          },
        }),
      ]),
    );
    renderCart();

    await screen.findByText("Chair");
    const video = document.querySelector('video[src="/red-clip.mp4"]');
    expect(video).not.toBeNull();
    expect(video).toHaveProperty("muted", true);
    expect(video).not.toHaveAttribute("autoplay");
  });
});

describe("CartView empty state", () => {
  it("sends Start Shopping to best sellers", async () => {
    apiMock.getCart.mockResolvedValue(summary([]));
    renderCart();

    const link = await screen.findByRole("link", { name: "Start Shopping" });
    expect(link).toHaveAttribute("href", "/collections/best-sellers");
  });
});

describe("CartView change options flow (mobile bottom sheet)", () => {
  it("opens the PDP add-to-cart sheet prefilled, replaces with one PATCH, and closes back to the cart", async () => {
    const replaced = blueLargeItem({ itemId: "item-1", quantity: 2, lineTotal: 240 });
    apiMock.getCart.mockResolvedValue(
      summary([item({ quantity: 2, lineTotal: 200 })]),
    );
    apiMock.replaceCartItem.mockResolvedValue(summary([replaced]));
    const user = userEvent.setup();
    renderCart();

    await screen.findByText("Chair");
    const trigger = screen.getByTestId("line-options-button-item-1");
    await user.click(trigger);

    const sheet = await screen.findByRole("dialog", { name: "Chair" });
    expect(within(sheet).getByTestId("variant-qty-red-small")).toHaveTextContent("2");
    expect(within(sheet).getByTestId("variant-qty-blue-large")).toHaveTextContent("0");

    await user.click(within(sheet).getByRole("button", { name: "Blue / Large" }));
    expect(within(sheet).getByTestId("variant-qty-blue-large")).toHaveTextContent("1");
    expect(within(sheet).getByTestId("variant-qty-red-small")).toHaveTextContent("0");

    await user.click(
      within(sheet).getByRole("button", { name: "Increase Blue / Large quantity" }),
    );
    expect(within(sheet).getByTestId("variant-qty-blue-large")).toHaveTextContent("2");
    expect(within(sheet).getByTestId("drawer-confirm")).toHaveTextContent("UPDATE CART");

    await user.click(within(sheet).getByTestId("drawer-confirm"));

    await waitFor(() => expect(apiMock.replaceCartItem).toHaveBeenCalledTimes(1));
    expect(apiMock.replaceCartItem).toHaveBeenCalledWith("cart-1", "item-1", {
      skuId: "sku-blue-large",
      quantity: 2,
    });
    expect(apiMock.addToCart).not.toHaveBeenCalled();

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Chair" })).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId("line-options-item-1")).toHaveTextContent(
      "Color: Blue · Size: Large · SKU: BLUE-LARGE",
    );
    expect(screen.getByTestId("line-quantity-item-1")).toHaveTextContent("×2");
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("announces the server error inside the sheet and preserves the cart", async () => {
    apiMock.replaceCartItem.mockRejectedValueOnce(
      new Error("Target SKU is no longer available"),
    );
    const user = userEvent.setup();
    renderCart();

    await screen.findByText("Chair");
    await user.click(screen.getByTestId("line-options-button-item-1"));

    const sheet = await screen.findByRole("dialog", { name: "Chair" });
    await waitFor(() =>
      expect(within(sheet).getByTestId("drawer-confirm")).toBeEnabled(),
    );
    await user.click(within(sheet).getByTestId("drawer-confirm"));

    expect(
      await within(sheet).findByText("Target SKU is no longer available"),
    ).toBeInTheDocument();
    expect(apiMock.getCart).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("line-options-item-1")).toHaveTextContent(
      "Color: Red · Size: Small · SKU: RED-SMALL",
    );

    await user.click(within(sheet).getByRole("button", { name: "Close options" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Chair" })).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId("line-options-item-1")).toHaveTextContent(
      "Color: Red · Size: Small · SKU: RED-SMALL",
    );
  });

  it("adds another variant through the same sheet and returns to the cart", async () => {
    const nextSummary = summary([
      item(),
      blueLargeItem({ itemId: "item-new" }),
    ]);
    apiMock.addToCart.mockResolvedValue(nextSummary);
    const user = userEvent.setup();
    renderCart();

    await screen.findByText("Chair");
    const addTrigger = screen.getByTestId("add-another-item-1");
    await user.click(addTrigger);

    const sheet = await screen.findByRole("dialog", { name: "Chair" });
    // Multi-variant products start empty in add mode; picking a row starts it at 1.
    expect(within(sheet).getByTestId("variant-qty-red-small")).toHaveTextContent("0");
    expect(within(sheet).getByTestId("variant-qty-blue-large")).toHaveTextContent("0");
    expect(within(sheet).getByTestId("drawer-confirm")).toBeDisabled();

    await user.click(within(sheet).getByRole("button", { name: "Blue / Large" }));
    expect(within(sheet).getByTestId("variant-qty-blue-large")).toHaveTextContent("1");
    expect(within(sheet).getByTestId("variant-qty-red-small")).toHaveTextContent("0");
    expect(within(sheet).getByTestId("drawer-confirm")).toHaveTextContent("ADD TO CART");

    await user.click(within(sheet).getByTestId("drawer-confirm"));

    await waitFor(() =>
      expect(apiMock.addToCart).toHaveBeenCalledWith({
        cartId: "cart-1",
        skuId: "sku-blue-large",
        quantity: 1,
      }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Chair" })).not.toBeInTheDocument(),
    );
    expect(screen.getAllByTestId(/^cart-line-/)).toHaveLength(2);
    expect(screen.getByTestId("line-options-item-new")).toHaveTextContent(
      "Color: Blue · Size: Large · SKU: BLUE-LARGE",
    );
    expect(screen.getByTestId("line-quantity-item-new")).toHaveTextContent("×1");
    expect(screen.getByTestId("add-another-item-new")).toBeInTheDocument();
    await waitFor(() => expect(addTrigger).toHaveFocus());
  });
});

describe("CartView change options flow (desktop drawer)", () => {
  it("replaces the SKU and quantity through the Add to Cart picker and closes back to the cart", async () => {
    installDesktopViewport(true);
    const replaced = blueLargeItem({ itemId: "item-1", quantity: 3, lineTotal: 360 });
    apiMock.getCart.mockResolvedValue(
      summary([item({ quantity: 2, lineTotal: 200 })]),
    );
    apiMock.replaceCartItem.mockResolvedValue(summary([replaced]));
    const user = userEvent.setup();
    renderCart();

    await screen.findByText("Chair");
    const trigger = screen.getByTestId("line-options-button-item-1");
    await user.click(trigger);

    const picker = await screen.findByRole("dialog", { name: "Change options" });
    const confirm = await within(picker).findByTestId("picker-confirm-chair");
    await waitFor(() => expect(confirm).toBeEnabled());
    expect(within(picker).getByRole("button", { name: "Red" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(picker).getByRole("button", { name: "Small" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(picker).getByTestId("picker-qty-chair")).toHaveTextContent("2");

    await user.click(within(picker).getByRole("button", { name: "Large" }));
    await user.click(within(picker).getByRole("button", { name: "Blue" }));
    await user.click(within(picker).getByRole("button", { name: "Increase quantity" }));
    expect(within(picker).getByTestId("picker-qty-chair")).toHaveTextContent("3");

    await user.click(confirm);

    await waitFor(() => expect(apiMock.replaceCartItem).toHaveBeenCalledTimes(1));
    expect(apiMock.replaceCartItem).toHaveBeenCalledWith("cart-1", "item-1", {
      skuId: "sku-blue-large",
      quantity: 3,
    });
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Change options" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId("line-options-item-1")).toHaveTextContent(
      "Color: Blue · Size: Large · SKU: BLUE-LARGE",
    );
    expect(screen.getByTestId("line-quantity-item-1")).toHaveTextContent("×3");
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("announces the server error and preserves the cart without a reload", async () => {
    installDesktopViewport(true);
    apiMock.replaceCartItem.mockRejectedValueOnce(
      new Error("Target SKU is no longer available"),
    );
    const user = userEvent.setup();
    renderCart();

    await screen.findByText("Chair");
    await user.click(screen.getByTestId("line-options-button-item-1"));

    const picker = await screen.findByRole("dialog", { name: "Change options" });
    const confirm = await within(picker).findByTestId("picker-confirm-chair");
    await waitFor(() => expect(confirm).toBeEnabled());
    await user.click(confirm);

    expect(
      await within(picker).findByTestId("picker-error-chair"),
    ).toHaveTextContent("Target SKU is no longer available");
    expect(apiMock.getCart).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("line-options-item-1")).toHaveTextContent(
      "Color: Red · Size: Small · SKU: RED-SMALL",
    );

    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Change options" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId("line-options-item-1")).toHaveTextContent(
      "Color: Red · Size: Small · SKU: RED-SMALL",
    );
  });

  it("adds another variant through Add to Cart and closes straight back to the cart", async () => {
    installDesktopViewport(true);
    const added = blueLargeItem({ itemId: "item-new" });
    apiMock.addToCart.mockResolvedValue(summary([item(), added]));
    const user = userEvent.setup();
    renderCart();

    await screen.findByText("Chair");
    const addTrigger = screen.getByTestId("add-another-item-1");
    await user.click(addTrigger);

    const picker = await screen.findByRole("dialog", { name: "Add to cart" });
    const confirm = await within(picker).findByTestId("picker-confirm-chair");
    expect(confirm).toBeDisabled();

    await user.click(within(picker).getByRole("button", { name: "Large" }));
    await user.click(within(picker).getByRole("button", { name: "Blue" }));
    expect(confirm).toBeEnabled();
    await user.click(confirm);

    await waitFor(() =>
      expect(apiMock.addToCart).toHaveBeenCalledWith({
        cartId: "cart-1",
        skuId: "sku-blue-large",
        quantity: 1,
      }),
    );
    // Cart-page pickers close instead of landing on the Added to cart screen.
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Add to cart" })).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole("dialog", { name: "Added to cart" })).not.toBeInTheDocument();
    expect(screen.getAllByTestId(/^cart-line-/)).toHaveLength(2);
    expect(screen.getByTestId("line-options-item-new")).toHaveTextContent(
      "Color: Blue · Size: Large · SKU: BLUE-LARGE",
    );
    expect(screen.getByTestId("line-quantity-item-new")).toHaveTextContent("×1");
    expect(screen.getByTestId("add-another-item-new")).toBeInTheDocument();
    await waitFor(() => expect(addTrigger).toHaveFocus());
  });
});

describe("CartView summary", () => {
  it("prices shipping as free, matching the checkout summary", async () => {
    renderCart();

    await screen.findByText("Chair");
    expect(screen.getByText("Shipping").nextElementSibling).toHaveTextContent(
      "Free",
    );
  });
});

/**
 * F01: a failed cart read must never be presented as an empty cart, and a
 * failed refresh must not discard the lines the shopper can still act on.
 */
describe("CartView read failures", () => {
  it("shows a retry instead of an empty cart when the first read fails", async () => {
    apiMock.getCart.mockRejectedValueOnce(
      Object.assign(new Error("Bad gateway"), { status: 502 }),
    );
    renderCart();

    expect(await screen.findByTestId("cart-load-error")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByText("Your cart is empty.")).not.toBeInTheDocument();
  });

  it("keeps the loaded lines and shows a retry when a refresh answers 502", async () => {
    renderCart();
    await screen.findByText("Chair");

    apiMock.getCart.mockRejectedValueOnce(
      Object.assign(new Error("Bad gateway"), { status: 502 }),
    );
    await act(async () => {
      window.dispatchEvent(new StorageEvent("storage", { key: "cartId" }));
    });

    await waitFor(() =>
      expect(screen.getByTestId("cart-load-error")).toBeInTheDocument(),
    );
    expect(screen.getByText("Chair")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});

/**
 * A delisted product keeps its SKU row, so stock alone reads as "Only 6
 * available" even though the line can never be checked out. The cart must
 * name the real reason and keep removal one tap away.
 */
describe("CartView delisted lines", () => {
  const delisted = item({
    itemId: "item-delisted",
    productName: "Mid-Century Rolling Clothes Rack",
    availableInventory: 6,
    unavailable: true,
    unavailableReason: "DELISTED",
  });

  it("labels a disabled product as delisted instead of low stock", async () => {
    apiMock.getCart.mockResolvedValue(summary([delisted]));
    renderCart();

    expect(
      await screen.findByTestId("item-status-item-delisted"),
    ).toHaveTextContent("Delisted");
    expect(screen.queryByText("Only 6 available")).not.toBeInTheDocument();
    expect(screen.getByTestId("line-options-button-item-delisted")).toBeDisabled();
    expect(screen.getByTestId("add-another-item-delisted")).toBeDisabled();
  });

  it("removes every unavailable line from one action", async () => {
    const user = userEvent.setup();
    apiMock.getCart.mockResolvedValue(summary([delisted]));
    apiMock.removeCartItem.mockResolvedValue(summary([]));
    renderCart();

    await user.click(
      await screen.findByRole("button", { name: "Remove unavailable" }),
    );

    await waitFor(() =>
      expect(apiMock.removeCartItem).toHaveBeenCalledWith(
        "cart-1",
        "item-delisted",
      ),
    );
  });
});
