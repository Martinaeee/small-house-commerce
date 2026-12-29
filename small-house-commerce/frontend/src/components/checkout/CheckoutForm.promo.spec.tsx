import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readAutosave, resolveCheckoutAttempt, writeAutosave, type CheckoutAutosaveSnapshot } from "@/lib/checkoutAutosave";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CheckoutForm } from "./CheckoutForm";

const eventsMock = vi.hoisted(() => ({ recordSubmitAttempt: vi.fn(), recordSubmitFailure: vi.fn() }));
vi.mock("@/lib/checkout-events", () => eventsMock);
const analyticsMock = vi.hoisted(() => ({ trackFirstParty: vi.fn() }));
vi.mock("@/lib/analytics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/analytics")>();
  return { ...actual, trackFirstParty: analyticsMock.trackFirstParty };
});
const apiMock = vi.hoisted(() => ({
  previewPromoCode: vi.fn(),
  getPaymentMethods: vi.fn(),
}));
const routerMock = vi.hoisted(() => ({ push: vi.fn() }));
const draftMock = vi.hoisted(() => ({
  readCheckoutDraft: vi.fn(),
  writeCheckoutDraft: vi.fn(),
}));
const checkoutLinesMock = vi.hoisted(() => vi.fn());
const validationMock = vi.hoisted(() => ({
  validateCheckoutForm: vi.fn(),
  validatePreferredDate: vi.fn(),
}));

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return {
    ...actual,
    api: {
      ...actual.api,
      previewPromoCode: apiMock.previewPromoCode,
      getPaymentMethods: apiMock.getPaymentMethods,
    },
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => routerMock }));
vi.mock("@/lib/checkoutDraft", () => draftMock);
vi.mock("./useCheckoutLines", () => ({
  useCheckoutLines: checkoutLinesMock,
}));
vi.mock("@/lib/checkoutValidation", async () => {
  const actual = await vi.importActual<typeof import("@/lib/checkoutValidation")>(
    "@/lib/checkoutValidation",
  );
  return {
    ...actual,
    validateCheckoutForm: validationMock.validateCheckoutForm,
    validatePreferredDate: validationMock.validatePreferredDate,
  };
});
const siteSettingsMock = vi.hoisted(() => ({
  current: {
    messengerUrl: null as string | null,
    supportEmail: "help@example.com",
    supportHours: "Mon-Fri",
    newsletterOfferAvailable: false,
    newsletterOfferTitle: "",
  },
}));
vi.mock("@/components/site/SiteSettingsProvider", () => ({
  useSiteSettings: () => siteSettingsMock.current,
}));
vi.mock("./PsgcAddressSelects", () => ({
  PsgcAddressSelects: () => null,
}));
vi.mock("@/lib/commerce-events", () => ({
  emitCommerceEvent: vi.fn(),
  initiateCheckoutEvent: vi.fn(() => ({ name: "InitiateCheckout" })),
  INITIATE_CHECKOUT_FIRED_KEY: "test_initiate_checkout",
}));

beforeEach(() => {
  vi.clearAllMocks();
  siteSettingsMock.current = {
    messengerUrl: null,
    supportEmail: "help@example.com",
    supportHours: "Mon-Fri",
    newsletterOfferAvailable: false,
    newsletterOfferTitle: "",
  };
  sessionStorage.clear();
  // Checkout autosave keeps its attempt in localStorage across visits; each
  // test must start with an empty tab or a previous note is restored.
  localStorage.clear();
  draftMock.readCheckoutDraft.mockReturnValue(null);
  apiMock.getPaymentMethods.mockResolvedValue({
    codEnabled: true,
    revision: 0,
    methods: [
      { id: "COD", enabled: true },
      { id: "CARD", enabled: false },
      { id: "GCASH", enabled: false },
      { id: "BPI", enabled: false },
    ],
  });
  validationMock.validateCheckoutForm.mockReturnValue({});
  validationMock.validatePreferredDate.mockReturnValue(null);
  checkoutLinesMock.mockReturnValue({
    isBuyNow: false,
    cartLoading: false,
    product: null,
    productError: null,
    cartBlocked: false,
    buyNowMatchedSku: true,
    ready: true,
    lines: [],
    orderItems: [{ skuId: "sku-1", quantity: 1 }],
    totals: {
      compareAtTotal: 100,
      subtotal: 100,
      savings: 0,
      discount: 0,
      total: 100,
    },
    total: 100,
  });
});

afterEach(() => vi.unstubAllGlobals());

const SAVED: CheckoutAutosaveSnapshot = {
  customer: { name: "Ana", phone: "0917", province: "", city: "", barangay: "", postalCode: "", streetAddress: "", landmark: "" },
  items: [{ skuId: "sku-1", quantity: 1 }],
  preferredDeliveryDate: null,
  promoCodeInput: "OLD10",
  promoCodeApplied: null,
  customerNote: "saved note",
};

const SUMMARY_LINE = {
  key: "line-1",
  slug: "flip-top-sofa-bed-table",
  name: "Height-Adjustable Flip-Top Sofa & Bed Table",
  variant: "",
  options: [{ label: "Color", value: "Walnut" }],
  thumbnail: {
    url: "/uploads/demo-thumb.png",
    type: "IMAGE" as const,
    altText: "Walnut table",
  },
  quantity: 1,
  unitPrice: 3699,
  compareAtPrice: 4599,
};

function mockSummaryLines() {
  checkoutLinesMock.mockReturnValue({
    isBuyNow: false,
    cartLoading: false,
    product: null,
    productError: null,
    cartBlocked: false,
    buyNowMatchedSku: true,
    ready: true,
    lines: [SUMMARY_LINE],
    orderItems: [{ skuId: "sku-1", quantity: 1 }],
    totals: {
      compareAtTotal: 4599,
      subtotal: 3699,
      savings: 900,
      discount: 0,
      total: 3699,
    },
    total: 3699,
  });
}

describe("CheckoutForm autosave restore races", () => {
  it("does not replace a saved draft with the initial blank form while restore is pending", async () => {
    const attempt = resolveCheckoutAttempt("cart:item-1");
    writeAutosave(attempt, 7, SAVED);
    let finish!: (response: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; }));
    vi.stubGlobal("fetch", fetchMock);
    const view = render(<CheckoutForm itemsParam="item-1" />);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 750)); });
    expect(readAutosave(attempt)?.snapshot).toEqual(SAVED);
    expect(fetchMock.mock.calls.length).toBeGreaterThan(0);
    await act(async () => {
      finish(new Response(JSON.stringify({ revision: 7, snapshot: SAVED }), { status: 200 }));
    });
    expect(await screen.findByDisplayValue("Ana")).toBeInTheDocument();
    view.unmount();
  });

  it("keeps a promo code typed before the restore returns", async () => {
    let finish!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; })));
    const user = userEvent.setup();
    const view = render(<CheckoutForm itemsParam="item-1" />);
    await user.click(screen.getByRole("button", { name: "Enter promo code" }));
    await user.type(screen.getByLabelText("Promo code"), "MY10");
    await act(async () => {
      finish(new Response(JSON.stringify({ revision: 7, snapshot: SAVED }), { status: 200 }));
    });
    expect(screen.getByLabelText("Promo code")).toHaveValue("MY10");
    view.unmount();
  });
});

describe("CheckoutForm promo code", () => {
  it("carries only a server-approved promo code into the checkout draft", async () => {
    const user = userEvent.setup();
    apiMock.previewPromoCode.mockResolvedValue({
      valid: true,
      discountAmount: 10,
      message: "",
    });
    render(<CheckoutForm itemsParam="item-1" />);

    await user.click(screen.getByRole("button", { name: "Enter promo code" }));
    await user.type(screen.getByLabelText("Promo code"), " save10 ");
    await user.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() =>
      expect(apiMock.previewPromoCode).toHaveBeenCalledWith("save10", 100),
    );

    await user.click(screen.getByTestId("review-order"));
    // The preferred-date picker is hidden for now, so the draft carries no
    // date (a stale restored value would otherwise reach the backend).
    expect(draftMock.writeCheckoutDraft).toHaveBeenCalledWith(
      expect.any(Object),
      null,
      undefined,
      "SAVE10",
      null,
      "COD",
    );
    expect(routerMock.push).toHaveBeenCalledWith(
      "/checkout/confirm?items=item-1&auto=1",
    );
  });

  it("blocks review while a promo preview is still pending", async () => {
    let resolve!: (value: {
      valid: boolean;
      discountAmount: number;
      message: string;
    }) => void;
    apiMock.previewPromoCode.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const user = userEvent.setup();
    render(<CheckoutForm itemsParam="item-1" />);

    await user.click(screen.getByRole("button", { name: "Enter promo code" }));
    await user.type(screen.getByLabelText("Promo code"), "SAVE10");
    await user.click(screen.getByRole("button", { name: "Apply" }));

    const review = screen.getByTestId("review-order");
    expect(review).toBeDisabled();
    await user.click(review);
    expect(draftMock.writeCheckoutDraft).not.toHaveBeenCalled();

    await act(async () => {
      resolve({ valid: true, discountAmount: 10, message: "" });
      await Promise.resolve();
    });
    await waitFor(() => expect(review).toBeEnabled());
  });
});

describe("CheckoutForm order notes", () => {
  it("carries the trimmed order note into the checkout draft", async () => {
    const user = userEvent.setup();
    render(<CheckoutForm itemsParam="item-1" />);

    await user.click(screen.getByTestId("checkout-notes-toggle"));
    await user.type(
      screen.getByTestId("checkout-notes"),
      "  Please call before delivery  ",
    );
    await user.click(screen.getByTestId("review-order"));

    expect(draftMock.writeCheckoutDraft).toHaveBeenCalledWith(
      expect.any(Object),
      null,
      undefined,
      null,
      "Please call before delivery",
      "COD",
    );
  });

  it("keeps the note optional: a blank note becomes null", async () => {
    const user = userEvent.setup();
    render(<CheckoutForm itemsParam="item-1" />);

    await user.click(screen.getByTestId("review-order"));

    expect(draftMock.writeCheckoutDraft).toHaveBeenCalledWith(
      expect.any(Object),
      null,
      undefined,
      null,
      null,
      "COD",
    );
  });

  it("limits the note to the 200 characters the order API accepts", async () => {
    const user = userEvent.setup();
    render(<CheckoutForm itemsParam="item-1" />);
    await user.click(screen.getByTestId("checkout-notes-toggle"));
    expect(screen.getByTestId("checkout-notes")).toHaveAttribute(
      "maxlength",
      "200",
    );
  });
});

describe("CheckoutForm totals summary", () => {
  it("prices shipping as free", async () => {
    const user = userEvent.setup();
    render(<CheckoutForm itemsParam="item-1" />);
    await user.click(screen.getByTestId("checkout-summary-toggle"));

    expect(screen.getByText("Shipping").nextElementSibling).toHaveTextContent(
      "Free",
    );
  });

  it("shows the pre-discount total as the subtotal and the saving below it", async () => {
    const user = userEvent.setup();
    checkoutLinesMock.mockReturnValue({
      isBuyNow: false,
      cartLoading: false,
      product: null,
      productError: null,
      cartBlocked: false,
      buyNowMatchedSku: true,
      ready: true,
      lines: [],
      orderItems: [{ skuId: "sku-1", quantity: 1 }],
      totals: {
        compareAtTotal: 130,
        subtotal: 100,
        savings: 30,
        discount: 0,
        total: 100,
      },
      total: 100,
    });
    render(<CheckoutForm itemsParam="item-1" />);
    await user.click(screen.getByTestId("checkout-summary-toggle"));

    // The money rows read: the pre-discount total, then what it saves.
    const subtotal = screen.getByTestId("checkout-subtotal-compare");
    expect(subtotal).toHaveTextContent("₱130.00");
    expect(subtotal).not.toHaveClass("line-through");
    expect(screen.getByText("You save").nextElementSibling).toHaveTextContent(
      "−₱30.00",
    );
    expect(screen.queryByText("Original price")).toBeNull();
  });

  it("shows the promo discount in the summary and lowers the total", async () => {
    const user = userEvent.setup();
    apiMock.previewPromoCode.mockResolvedValue({
      valid: true,
      discountAmount: 10,
      message: "",
    });
    render(<CheckoutForm itemsParam="item-1" />);

    await user.click(screen.getByRole("button", { name: "Enter promo code" }));
    await user.type(screen.getByLabelText("Promo code"), "save10");
    await user.click(screen.getByRole("button", { name: "Apply" }));

    await user.click(screen.getByTestId("checkout-summary-toggle"));
    expect(await screen.findByTestId("checkout-promo-discount")).toHaveTextContent(
      "−₱10.00",
    );
    expect(
      screen.getByText("Total (COD)").nextElementSibling,
    ).toHaveTextContent("₱90.00");
  });

  it("drops the promo discount again when the code is cleared", async () => {
    const user = userEvent.setup();
    apiMock.previewPromoCode.mockResolvedValue({
      valid: true,
      discountAmount: 10,
      message: "",
    });
    render(<CheckoutForm itemsParam="item-1" />);

    await user.click(screen.getByRole("button", { name: "Enter promo code" }));
    await user.type(screen.getByLabelText("Promo code"), "save10");
    await user.click(screen.getByRole("button", { name: "Apply" }));
    await user.click(screen.getByTestId("checkout-summary-toggle"));
    expect(await screen.findByTestId("checkout-promo-discount")).toBeTruthy();

    await user.clear(screen.getByLabelText("Promo code"));
    await user.type(screen.getByLabelText("Promo code"), "x");

    expect(screen.queryByTestId("checkout-promo-discount")).toBeNull();
    expect(
      screen.getByText("Total (COD)").nextElementSibling,
    ).toHaveTextContent("₱100.00");
  });

  it("shows the subscribe offer with its benefit under the promo entry", () => {
    siteSettingsMock.current = {
      messengerUrl: null,
      supportEmail: "help@example.com",
      supportHours: "Mon-Fri",
      newsletterOfferAvailable: true,
      newsletterOfferTitle: "Subscribe and get ₱99 off your first order",
    };
    render(<CheckoutForm itemsParam="item-1" />);

    const promoEntry = screen.getByRole("button", {
      name: "Enter promo code",
    });
    const offer = screen.getByTestId("newsletter-offer-prompt");
    expect(offer).toHaveTextContent(
      "Subscribe and get ₱99 off your first order",
    );
    expect(offer).toHaveAttribute(
      "aria-label",
      "Subscribe and get ₱99 off your first order",
    );
    expect(offer.parentElement).toBe(promoEntry.parentElement);
  });

  it("keeps both promo entries visible while the summary is collapsed", () => {
    siteSettingsMock.current = {
      messengerUrl: null,
      supportEmail: "help@example.com",
      supportHours: "Mon-Fri",
      newsletterOfferAvailable: true,
      newsletterOfferTitle: "Subscribe and get ₱99 off your first order",
    };
    render(<CheckoutForm itemsParam="item-1" />);

    expect(screen.getByTestId("checkout-summary-toggle")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(
      screen.getByRole("button", { name: "Enter promo code" }),
    ).toBeVisible();
    expect(screen.getByTestId("newsletter-offer-prompt")).toHaveTextContent(
      "Subscribe and get ₱99 off your first order",
    );
  });

  it("hides the subscribe link when the backend has no live promo code", () => {
    siteSettingsMock.current = {
      messengerUrl: null,
      supportEmail: "help@example.com",
      supportHours: "Mon-Fri",
      newsletterOfferAvailable: false,
      newsletterOfferTitle: "Subscribe and get ₱99 off your first order",
    };
    render(<CheckoutForm itemsParam="item-1" />);

    expect(screen.queryByTestId("newsletter-offer-prompt")).toBeNull();
  });
});

describe("CheckoutForm mobile summary order", () => {
  it("records an attempt even when validation fails, with the first invalid field", async () => {
    validationMock.validateCheckoutForm.mockReturnValue({ phone: "Enter a valid mobile number" });
    render(<CheckoutForm itemsParam="item-1" />);
    await userEvent.setup().click(screen.getByTestId("review-order"));
    expect(eventsMock.recordSubmitAttempt).toHaveBeenCalledTimes(1);
    expect(eventsMock.recordSubmitFailure).toHaveBeenCalledWith(expect.objectContaining({
      step: "form", reason: "VALIDATION", field: "phone", items: [{ skuId: "sku-1", quantity: 1, variantName: null }],
    }));
    expect(routerMock.push).not.toHaveBeenCalled();
  });
  it("lays the page out address → summary (with notes and payment) → submit", async () => {
    const user = userEvent.setup();
    apiMock.getPaymentMethods.mockResolvedValue({
      codEnabled: true,
      revision: 0,
      methods: [
        { id: "COD", enabled: true },
        { id: "CARD", enabled: true },
        { id: "GCASH", enabled: false },
        { id: "BPI", enabled: false },
      ],
    });
    render(<CheckoutForm itemsParam="item-1" />);

    const totals = screen.getByTestId("checkout-totals");
    const summarySection = totals.closest("section")!;
    const address = screen.getByLabelText("Delivery address");
    const payment = await screen.findByTestId("checkout-payment-section");
    const submit = screen.getByTestId("review-order");

    // One card carries the items, the totals, the payment choice and the note.
    expect(summarySection).toHaveAttribute("aria-label", "Order summary");
    expect(summarySection.contains(totals)).toBe(true);
    expect(totals.contains(payment)).toBe(true);
    await user.click(screen.getByTestId("checkout-notes-toggle"));
    expect(summarySection.contains(screen.getByTestId("checkout-notes"))).toBe(true);
    await user.click(screen.getByTestId("checkout-summary-toggle"));
    // Shopee/JD checkout order: title, address, items, then payment, submit.
    expect(
      address.compareDocumentPosition(summarySection) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getByText("Total").compareDocumentPosition(payment) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      payment.compareDocumentPosition(screen.getByRole("button", { name: "Enter promo code" })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      summarySection.compareDocumentPosition(submit) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // The preferred-date picker and the small print are hidden for now.
    expect(screen.queryByTestId("checkout-preferred-date")).toBeNull();
    expect(screen.queryByTestId("checkout-preferred-date-hint")).toBeNull();
    expect(screen.queryByTestId("checkout-privacy-note")).toBeNull();
    // With no saved address the card invites adding one instead of shouting.
    expect(address).toHaveTextContent(/No delivery address yet/);
  });

  it("keeps the collapsed summary scannable: item, prices, promo and note lines", () => {
    mockSummaryLines();
    render(<CheckoutForm itemsParam="item-1" />);

    const toggle = screen.getByTestId("checkout-summary-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveTextContent("Show");

    const compact = screen.getByTestId("order-preview-compact");
    expect(within(compact).getByAltText("Walnut table")).toBeInTheDocument();
    expect(
      within(compact).getByText("Height-Adjustable Flip-Top Sofa & Bed Table"),
    ).toBeInTheDocument();
    expect(within(compact).getByText("₱4,599.00")).toHaveClass("line-through");
    expect(within(compact).getByText("₱3,699.00")).toBeInTheDocument();

    // Only the detailed rows stay folded; shipping and the total always show.
    expect(screen.queryByText("Item Subtotal")).toBeNull();
    expect(screen.getByText("Shipping").nextElementSibling).toHaveTextContent(
      "Free",
    );
    expect(screen.getByTestId("checkout-total-label")).toHaveTextContent(
      "Total (COD)",
    );
    expect(
      screen.getByTestId("checkout-total-label").nextElementSibling,
    ).toHaveTextContent("₱3,699.00");
    // COD is the only live method: there is no choice to show.
    expect(screen.queryByTestId("checkout-payment-section")).toBeNull();
    expect(screen.getByRole("button", { name: "Enter promo code" })).toBeInTheDocument();
    expect(screen.getByTestId("checkout-notes-toggle")).toBeInTheDocument();
    expect(screen.queryByTestId("checkout-notes")).toBeNull();
  });

  it("offers a mobile back link to the product landing page", () => {
    mockSummaryLines();
    render(<CheckoutForm itemsParam="item-1" />);

    const back = screen.getByTestId("checkout-back-to-product");
    expect(back).toHaveAttribute(
      "href",
      "/products/flip-top-sofa-bed-table",
    );
    expect(back).toHaveTextContent("Back to product");
    expect(back).toHaveClass("lg:hidden");
  });

  it("reveals the detailed money rows only when the summary is expanded", async () => {
    const user = userEvent.setup();
    mockSummaryLines();
    render(<CheckoutForm itemsParam="item-1" />);

    expect(screen.queryByText("Item Subtotal")).toBeNull();
    expect(screen.queryByText("You save")).toBeNull();
    expect(screen.getByText("Shipping")).toBeInTheDocument();
    expect(screen.getByTestId("checkout-total-label")).toHaveTextContent(
      "Total (COD)",
    );

    await user.click(screen.getByTestId("checkout-summary-toggle"));
    expect(screen.getByTestId("checkout-summary-toggle")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Item Subtotal")).toBeInTheDocument();
    expect(screen.getByTestId("checkout-total-label")).toHaveTextContent(
      "Total (COD)",
    );
    expect(screen.getByText("Shipping").nextElementSibling).toHaveTextContent("Free");
    expect(screen.getByText("You save").nextElementSibling).toHaveTextContent("−₱900.00");

    await user.click(screen.getByTestId("checkout-summary-toggle"));
    expect(screen.queryByText("Item Subtotal")).toBeNull();
    expect(screen.queryByText("You save")).toBeNull();
    expect(screen.getByText("Shipping")).toBeInTheDocument();
    expect(screen.getByTestId("checkout-total-label")).toHaveTextContent(
      "Total (COD)",
    );
  });

  it("uses the neutral Total label once two or more payment methods are enabled", async () => {
    apiMock.getPaymentMethods.mockResolvedValue({
      codEnabled: true,
      revision: 0,
      methods: [
        { id: "COD", enabled: true },
        { id: "CARD", enabled: true },
        { id: "GCASH", enabled: true },
        { id: "BPI", enabled: false },
      ],
    });
    mockSummaryLines();
    render(<CheckoutForm itemsParam="item-1" />);

    await waitFor(() =>
      expect(screen.getByTestId("checkout-total-label")).toHaveTextContent(
        "Total",
      ),
    );
    expect(screen.getByTestId("checkout-total-label")).not.toHaveTextContent(
      "Total (COD)",
    );
  });

  it("places the payment choice inside the summary, under the total and above the promo code", async () => {
    const user = userEvent.setup();
    apiMock.getPaymentMethods.mockResolvedValue({
      codEnabled: true,
      revision: 0,
      methods: [
        { id: "COD", enabled: true },
        { id: "CARD", enabled: true },
        { id: "GCASH", enabled: false },
        { id: "BPI", enabled: false },
      ],
    });
    render(<CheckoutForm itemsParam="item-1" />);

    const payment = await screen.findByTestId("checkout-payment-section");
    expect(payment).toHaveClass("border-t");
    const selector = within(payment).getByTestId("payment-method-selector");
    expect(selector).toBeInTheDocument();
    expect(selector.className).not.toMatch(/rounded-lg|bg-card|p-5/);
    expect(
      await within(payment).findByText("Cash on Delivery"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("checkout-totals").contains(payment)).toBe(true);
    // No visible "Payment method" heading: the total above already frames it.
    expect(within(payment).getByText("Payment method")).toHaveClass("sr-only");
    await user.click(screen.getByTestId("checkout-summary-toggle"));
    expect(
      screen.getByText("Total").compareDocumentPosition(payment) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      payment.compareDocumentPosition(screen.getByRole("button", { name: "Enter promo code" })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("orders street → postal code → landmark and keeps street copy compact", async () => {
    render(<CheckoutForm itemsParam="item-1" />);

    await screen.findByRole("dialog");
    const street = document.getElementById("checkout-address")!;
    const postal = document.getElementById("checkout-postal-code")!;
    const landmark = document.getElementById("checkout-landmark")!;

    expect(
      street.compareDocumentPosition(postal) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      postal.compareDocumentPosition(landmark) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(street).toHaveClass("h-10", "text-sm", "leading-5");
  });

  it("opens the address dialog when PLACE ORDER fails validation", async () => {
    validationMock.validateCheckoutForm.mockReturnValue({ name: "Full name is required" });
    render(<CheckoutForm itemsParam="item-1" />);
    await userEvent.setup().click(screen.getByTestId("review-order"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByTestId("checkout-address-submit")).toBeInTheDocument();
    expect(routerMock.push).not.toHaveBeenCalled();
  });
});

describe("CheckoutForm address validation telemetry", () => {
  it("records the dialog opening and a blocked address submit", async () => {
    validationMock.validateCheckoutForm.mockReturnValue({
      province: "Choose a province",
      city: "Choose a city",
    });
    render(<CheckoutForm itemsParam="item-1" />);
    await screen.findByRole("dialog");
    expect(analyticsMock.trackFirstParty).toHaveBeenCalledWith(
      "ADDRESS_DIALOG_OPEN",
      expect.objectContaining({
        metadata: expect.objectContaining({ trigger: "auto" }),
      }),
    );

    await userEvent.setup().click(screen.getByTestId("checkout-address-submit"));
    expect(analyticsMock.trackFirstParty).toHaveBeenCalledWith(
      "CHECKOUT_VALIDATION_BLOCKED",
      expect.objectContaining({
        metadata: expect.objectContaining({ step: "address" }),
      }),
    );
  });
});

describe("CheckoutForm Buy Now item load failure", () => {  it("offers an explicit retry instead of a dead end", async () => {
    const retry = vi.fn();
    checkoutLinesMock.mockReturnValue({
      isBuyNow: true,
      cartLoading: false,
      product: null,
      productError: true,
      cartBlocked: false,
      buyNowMatchedSku: false,
      ready: false,
      lines: [],
      orderItems: [],
      totals: { compareAtTotal: 0, subtotal: 0, savings: 0, discount: 0, total: 0 },
      total: null,
      retry,
    });
    render(<CheckoutForm skuId="sku-1" slug="pegboard" />);

    expect(await screen.findByText(/couldn't load this item/i)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Continue shopping" }),
    ).toHaveAttribute("href", "/collections/best-sellers");
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

describe("CheckoutForm empty cart", () => {
  it("sends Start shopping to best sellers", () => {
    checkoutLinesMock.mockReturnValue({
      isBuyNow: false,
      cartLoading: false,
      product: null,
      productError: null,
      cartBlocked: false,
      buyNowMatchedSku: true,
      ready: false,
      lines: [],
      orderItems: [],
      totals: { compareAtTotal: 0, subtotal: 0, savings: 0, discount: 0, total: 0 },
      total: 0,
    });
    render(<CheckoutForm itemsParam="item-1" />);

    expect(
      screen.getByRole("link", { name: "Start shopping" }),
    ).toHaveAttribute("href", "/collections/best-sellers");
  });
});
