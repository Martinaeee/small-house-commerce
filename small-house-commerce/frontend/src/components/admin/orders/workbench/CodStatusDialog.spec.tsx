import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CodStatusDialog } from "./CodStatusDialog";

const apiMock = vi.hoisted(() => ({
  updateCodStatus: vi.fn(),
}));

vi.mock("@/lib/admin-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/admin-api")>(
    "@/lib/admin-api",
  );
  return { ...actual, adminApi: { ...actual.adminApi, ...apiMock } };
});

vi.mock("@/lib/admin-i18n", async () => {
  const actual = await vi.importActual<typeof import("@/lib/admin-i18n")>(
    "@/lib/admin-i18n",
  );
  return {
    ...actual,
    useAdminI18n: () => ({ t: (key: string) => key, lang: "en" }),
  };
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("CodStatusDialog", () => {
  it("saves a COD status with reference, date and note", async () => {
    apiMock.updateCodStatus.mockResolvedValue({ id: "order-1", paymentStatus: "COLLECTED" });
    const onSaved = vi.fn();
    render(
      <CodStatusDialog
        open
        orderId="order-1"
        orderNumber="PH100030"
        currentStatus="COD_PENDING"
        currentReference={null}
        currentPaidAt={null}
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    );

    await userEvent.selectOptions(
      screen.getByLabelText("orders_cod_status"),
      "COLLECTED",
    );
    await userEvent.type(
      screen.getByLabelText("orders_cod_reference"),
      "J&T-REF-1",
    );
    await userEvent.type(
      screen.getByLabelText("orders_cod_paid_at"),
      "2026-12-24T10:00",
    );
    await userEvent.type(
      screen.getByLabelText("orders_cod_note"),
      "Rider remitted",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "orders_cod_save" }),
    );

    await waitFor(() =>
      expect(apiMock.updateCodStatus).toHaveBeenCalledWith("order-1", {
        status: "COLLECTED",
        reference: "J&T-REF-1",
        paidAt: new Date("2026-12-24T10:00").toISOString(),
        note: "Rider remitted",
      }),
    );
    expect(onSaved).toHaveBeenCalled();
  });

  it("shows the server error and keeps the dialog open on failure", async () => {
    apiMock.updateCodStatus.mockRejectedValue(new Error("COD status locked"));
    const onSaved = vi.fn();
    render(
      <CodStatusDialog
        open
        orderId="order-1"
        orderNumber="PH100030"
        currentStatus="COD_PENDING"
        currentReference={null}
        currentPaidAt={null}
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    );

    await userEvent.click(
      screen.getByRole("button", { name: "orders_cod_save" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("COD status locked");
    expect(onSaved).not.toHaveBeenCalled();
  });
});
