import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AdminI18nProvider } from "@/lib/admin-i18n";
import { PdpBannerFields, type PdpBannerDraft } from "./PdpBannerFields";

/**
 * The banner section can offer banners the admin has used before. Selecting
 * one fills copy and colours in one go; without history the picker stays out
 * of the way.
 */
function renderFields(
  onChange: (patch: Partial<PdpBannerDraft>) => void,
  history: PdpBannerDraft[] = [],
) {
  return render(
    <AdminI18nProvider>
      <PdpBannerFields
        id="pf-pdp-banner"
        value={{ text: "", background: "", textColor: "" }}
        onChange={onChange}
        history={history}
      />
    </AdminI18nProvider>,
  );
}

describe("PdpBannerFields history picker", () => {
  it("offers the remembered banners when history exists", () => {
    renderFields(vi.fn(), [
      { text: "Weekend offer", background: "#a85238", textColor: "#ffffff" },
      { text: "11.11 sale", background: "#a23838", textColor: "" },
    ]);

    const picker = screen.getByRole("combobox");
    expect(picker).toBeTruthy();
    expect(screen.getByRole("option", { name: /Weekend offer/ })).toBeTruthy();
    expect(screen.getByRole("option", { name: /11\.11 sale/ })).toBeTruthy();
  });

  it("fills text and colours when a remembered banner is chosen", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderFields(onChange, [
      { text: "Weekend offer", background: "#a85238", textColor: "#ffffff" },
      { text: "11.11 sale", background: "#a23838", textColor: "" },
    ]);

    await user.selectOptions(screen.getByRole("combobox"), "1");

    expect(onChange).toHaveBeenCalledWith({
      text: "11.11 sale",
      background: "#a23838",
      textColor: "",
    });
  });

  it("renders no picker when nothing has been remembered yet", () => {
    renderFields(vi.fn(), []);

    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("shows the daily countdown sample in the preview only when enabled", () => {
    const { rerender } = render(
      <AdminI18nProvider>
        <PdpBannerFields
          id="pf-pdp-banner"
          value={{ text: "Weekend offer", background: "#a85238", textColor: "" }}
          onChange={vi.fn()}
        />
      </AdminI18nProvider>,
    );
    expect(screen.queryByTestId("pdp-banner-countdown")).toBeNull();

    rerender(
      <AdminI18nProvider>
        <PdpBannerFields
          id="pf-pdp-banner"
          value={{ text: "Weekend offer", background: "#a85238", textColor: "" }}
          onChange={vi.fn()}
          countdownEnabled
        />
      </AdminI18nProvider>,
    );
    const timer = screen.getByTestId("pdp-banner-countdown");
    expect(timer.querySelector("svg")).toBeTruthy();
    expect(timer.querySelectorAll("[data-countdown-unit]")).toHaveLength(3);
    expect(timer.textContent).not.toMatch(/ends in/i);
  });
});
