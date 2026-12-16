import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CheckoutAddressDialog } from "./CheckoutAddressDialog";

const analyticsMock = vi.hoisted(() => ({ trackFirstParty: vi.fn() }));
vi.mock("@/lib/analytics", () => analyticsMock);

const VALUES = {
  name: "Ana",
  phone: "0917",
  province: "Metro Manila",
  city: "Caloocan",
  barangay: "",
  postalCode: "",
  streetAddress: "",
  landmark: "",
};

function renderDialog() {
  render(
    <CheckoutAddressDialog
      open
      values={VALUES}
      errors={{}}
      postalAuto={null}
      postalOptions={[{ label: "Caloocan", zip: "1400" }]}
      locating={false}
      locationError={null}
      locationNotice={null}
      onChange={vi.fn()}
      onProvinceChange={vi.fn()}
      onCityChange={vi.fn()}
      onBarangayChange={vi.fn()}
      onUseMyLocation={vi.fn()}
      onCancel={vi.fn()}
      onSubmit={vi.fn()}
    />,
  );
}

async function openRegionPicker() {
  await userEvent.setup().click(screen.getByTestId("checkout-region-trigger"));
}

function barangayResponse(names: string[]): Response {
  return new Response(
    JSON.stringify({
      city: "Caloocan",
      barangays: names.map((name, index) => ({ code: String(index + 1), name })),
    }),
    { status: 200 },
  );
}

afterEach(() => vi.unstubAllGlobals());

beforeEach(() => {
  analyticsMock.trackFirstParty.mockClear();
});

describe("CheckoutAddressDialog barangay loading", () => {
  it("offers a retry when the list fails to load instead of showing an empty result", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("boom", { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);
    renderDialog();
    await openRegionPicker();

    expect(await screen.findByText("Could not load barangays.")).toBeInTheDocument();
    expect(screen.queryByText("No match — adjust the search.")).not.toBeInTheDocument();

    fetchMock.mockResolvedValue(barangayResponse(["Barangay 1"]));
    await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }));

    expect(
      await screen.findByRole("button", { name: "Barangay 1" }),
    ).toBeInTheDocument();
  });

  it("matches the region selector's field typography inside every input", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(barangayResponse(["Barangay 1"])));
    renderDialog();
    await openRegionPicker();

    expect(screen.getByTestId("checkout-region-trigger")).toHaveClass("text-sm");
    for (const id of [
      "checkout-name",
      "checkout-phone",
      "checkout-address",
      "checkout-postal-code",
      "checkout-landmark",
    ]) {
      expect(document.getElementById(id)).toHaveClass("text-sm", "leading-5");
    }
    expect(screen.getByPlaceholderText("Search barangay")).toHaveClass("text-base");
  });

  it("records the region-picker funnel so blocked shoppers can be diagnosed", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(barangayResponse(["Barangay 1"])));
    renderDialog();

    await openRegionPicker();
    expect(analyticsMock.trackFirstParty).toHaveBeenCalledWith(
      "CHECKOUT_REGION_PICKER_OPENED",
    );

    await userEvent.setup().click(screen.getByRole("tab", { name: "Province" }));
    await userEvent.setup().click(screen.getByRole("button", { name: "Metro Manila" }));
    expect(analyticsMock.trackFirstParty).toHaveBeenCalledWith(
      "CHECKOUT_REGION_SELECTED",
      expect.objectContaining({ metadata: { level: "province" } }),
    );
  });
});
