import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { JtLabelButton } from "./JtLabelButton";

const apiMock = vi.hoisted(() => ({
  getJtShipmentLabel: vi.fn(),
}));

vi.mock("@/lib/admin-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/admin-api")>(
    "@/lib/admin-api",
  );
  return { ...actual, adminApi: { ...actual.adminApi, ...apiMock } };
});

beforeEach(() => {
  vi.clearAllMocks();
  URL.createObjectURL = vi.fn(() => "blob:label-pdf");
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(window, "open").mockImplementation(() =>
    ({ opener: null, location: { href: "" }, close: vi.fn() }) as unknown as Window,
  );
});

describe("JtLabelButton", () => {
  it("fetches the PDF label and opens it in a new tab", async () => {
    apiMock.getJtShipmentLabel.mockResolvedValue({
      billCode: "200005137575",
      label: null,
      pdfBase64: "JVBERi0=",
    });
    const popup = { opener: null, location: { href: "" }, close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);

    render(
      <JtLabelButton
        shipmentId="ship-1"
        trackingNumber="200005137575"
        t={(key) => key}
      />,
    );

    await userEvent.click(
      screen.getByRole("button", { name: /orders_jt_label_print/ }),
    );

    await waitFor(() =>
      expect(apiMock.getJtShipmentLabel).toHaveBeenCalledWith("ship-1"),
    );
    expect(popup.location.href).toBe("blob:label-pdf");
    expect(URL.createObjectURL).toHaveBeenCalled();
  });

  it("closes the tab and shows the error when printing fails", async () => {
    apiMock.getJtShipmentLabel.mockRejectedValue(new Error("label unavailable"));
    const popup = { opener: null, location: { href: "" }, close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);

    render(
      <JtLabelButton
        shipmentId="ship-1"
        trackingNumber="200005137575"
        t={(key) => key}
      />,
    );

    await userEvent.click(
      screen.getByRole("button", { name: /orders_jt_label_print/ }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("label unavailable");
    expect(popup.close).toHaveBeenCalled();
  });
});
