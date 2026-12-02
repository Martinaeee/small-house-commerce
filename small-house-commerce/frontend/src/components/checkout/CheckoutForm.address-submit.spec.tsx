import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CheckoutForm } from "./CheckoutForm";

/**
 * Address dialog submit semantics.
 *
 * Shoppers who click PLACE ORDER while the address is incomplete get the
 * dialog instead of an error, then fill it in — and used to stop there,
 * assuming Submit had placed the order. When the dialog was opened by that
 * PLACE ORDER attempt, its Submit now continues straight into the order
 * confirmation; a dialog opened for editing must stay a plain editor.
 */
const eventsMock = vi.hoisted(() => ({ recordSubmitAttempt: vi.fn(), recordSubmitFailure: vi.fn() }));
vi.mock("@/lib/checkout-events", () => eventsMock);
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
vi.mock("./useCheckoutLines", () => ({ useCheckoutLines: checkoutLinesMock }));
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
vi.mock("@/components/site/SiteSettingsProvider", () => ({
  useSiteSettings: () => ({
    messengerUrl: null,
    supportEmail: "help@example.com",
    supportHours: "Mon-Fri",
    newsletterOfferAvailable: false,
    newsletterOfferTitle: "",
  }),
}));
vi.mock("./PsgcAddressSelects", () => ({ PsgcAddressSelects: () => null }));
vi.mock("@/lib/commerce-events", () => ({
  emitCommerceEvent: vi.fn(),
  initiateCheckoutEvent: vi.fn(() => ({ name: "InitiateCheckout" })),
  INITIATE_CHECKOUT_FIRED_KEY: "test_initiate_checkout",
}));

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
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
    totals: { compareAtTotal: 100, subtotal: 100, savings: 0, discount: 0, total: 100 },
    total: 100,
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ revision: 1, snapshot: null }), { status: 200 })),
  );
});

async function waitForAutoDialog() {
  // The empty form auto-opens the address dialog once the draft restore
  // settles; close it so each test controls how the dialog gets opened.
  const submit = await screen.findByTestId("checkout-address-submit", {}, { timeout: 3000 });
  expect(submit).toBeInTheDocument();
  await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByTestId("checkout-address-submit")).toBeNull());
}

describe("address dialog submit", () => {
  it("closes the dialog without placing the order; the fixed bar button submits instead", async () => {
    const user = userEvent.setup();
    validationMock.validateCheckoutForm
      .mockReturnValueOnce({ phone: "Please enter your mobile number." })
      .mockReturnValue({});
    render(<CheckoutForm itemsParam="item-1" />);
    await waitForAutoDialog();

    await user.click(screen.getByRole("button", { name: "PLACE ORDER" }));
    const submit = await screen.findByTestId("checkout-address-submit");
    expect(eventsMock.recordSubmitFailure).toHaveBeenCalledTimes(1);

    await act(async () => {
      await user.click(submit);
    });
    await waitFor(() => expect(screen.queryByTestId("checkout-address-submit")).toBeNull());
    expect(routerMock.push).not.toHaveBeenCalled();

    // The submit lives in the slim fixed bar and stays reachable.
    const bar = screen.getByTestId("checkout-submit-bar");
    await user.click(within(bar).getByTestId("review-order"));
    await waitFor(() =>
      expect(routerMock.push).toHaveBeenCalledWith(expect.stringContaining("/checkout/confirm")),
    );
    expect(routerMock.push.mock.calls[0][0]).toContain("auto=1");
  });

  it("never places the order from the auto-opened dialog", async () => {
    const user = userEvent.setup();
    validationMock.validateCheckoutForm.mockReturnValue({});
    render(<CheckoutForm itemsParam="item-1" />);
    const submit = await screen.findByTestId("checkout-address-submit", {}, { timeout: 3000 });

    await user.click(submit);

    await waitFor(() => expect(screen.queryByTestId("checkout-address-submit")).toBeNull());
    expect(routerMock.push).not.toHaveBeenCalled();
  });

  it("stays a plain editor when opened from Add address", async () => {
    const user = userEvent.setup();
    validationMock.validateCheckoutForm.mockReturnValue({});
    render(<CheckoutForm itemsParam="item-1" />);
    await waitForAutoDialog();

    await user.click(screen.getByRole("button", { name: "Add address" }));
    const submit = await screen.findByTestId("checkout-address-submit");
    await user.click(submit);

    await waitFor(() => expect(screen.queryByTestId("checkout-address-submit")).toBeNull());
    expect(routerMock.push).not.toHaveBeenCalled();
  });

  it("forgets the place-order intent when the dialog is cancelled", async () => {
    const user = userEvent.setup();
    validationMock.validateCheckoutForm
      .mockReturnValueOnce({ phone: "Please enter your mobile number." })
      .mockReturnValue({});
    render(<CheckoutForm itemsParam="item-1" />);
    await waitForAutoDialog();

    // PLACE ORDER opens the dialog with place-intent, shopper cancels…
    await user.click(screen.getByRole("button", { name: "PLACE ORDER" }));
    await screen.findByTestId("checkout-address-submit");
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    // …then reopens it just to edit: Submit must not place the order.
    await user.click(screen.getByRole("button", { name: "Add address" }));
    const submit = await screen.findByTestId("checkout-address-submit");
    await user.click(submit);

    await waitFor(() => expect(screen.queryByTestId("checkout-address-submit")).toBeNull());
    expect(routerMock.push).not.toHaveBeenCalled();
  });
});
