import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import JtCargoSettingsPage from "./page";

const apiMock = vi.hoisted(() => ({
  getJtCargoHealth: vi.fn(),
  getJtWarehouseProfiles: vi.fn(),
  updateJtWarehouseProfile: vi.fn(),
  getJtAddressMappings: vi.fn(),
  saveJtAddressMapping: vi.fn(),
}));

vi.mock("@/lib/admin-api", () => ({ adminApi: apiMock }));
vi.mock("@/lib/admin-i18n", () => ({
  useAdminI18n: () => ({ t: (key: string) => key, lang: "en", setLang: () => {} }),
}));

const OFF_HEALTH = {
  enabled: false,
  pausedUntil: null,
  lastSuccessAt: null,
  lastError: null,
  counts: { due: 0, unknownScans: 0 },
  cost: { enabled: false, pausedUntil: null, lastSuccessAt: null, lastError: null, counts: { pending: 0, unconfigured: 0, unmapped: 0, unavailable: 0 } },
};

const PROFILE = {
  id: "profile-1", warehouseId: "wh-1", warehouseName: "Davao", status: "UNCONFIGURED", currency: "PHP",
  paymentType: 1, expressType: "GMA", deliveryType: "DOOR", goodsType: "HOME",
  sendProvince: "DAVAO DEL SUR", sendCity: "DAVAO", sendArea: "BUHANGIN", createdAt: "yesterday", updatedAt: "today",
  credentialKey: "must-not-leak", apiAccount: "must-not-leak", privateKey: "must-not-leak", customerCode: "must-not-leak", passwordCipher: "must-not-leak", unknown: "must-not-leak",
};
const MAPPING = {
  id: "mapping-1", psgcKey: "derived-key", psgcProvince: "Metro Manila", psgcCity: "Quezon City", psgcBarangay: "Kamuning",
  jtProvince: "METRO-MANILA", jtCity: "QUEZON", jtArea: "KAMUNING", status: "AUTO_VERIFIED", verifiedAt: "yesterday", createdAt: "yesterday", updatedAt: "today",
};

beforeEach(() => {
  vi.resetAllMocks();
  apiMock.getJtCargoHealth.mockResolvedValue(OFF_HEALTH);
  apiMock.getJtWarehouseProfiles.mockResolvedValue([]);
  apiMock.getJtAddressMappings.mockResolvedValue([]);
  apiMock.updateJtWarehouseProfile.mockResolvedValue({});
  apiMock.saveJtAddressMapping.mockResolvedValue({});
});

describe("JtCargoSettingsPage", () => {
  it("shows a disabled J&T integration without credentials", async () => {
    render(<JtCargoSettingsPage />);

    expect(await screen.findByText("jt_cargo_settings_off")).toBeInTheDocument();
    // The page never shows or edits keys; credentials live on the server.
    expect(screen.getByText("jt_cargo_server_credentials")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("shows loading instead of the disabled state before the request finishes", () => {
    // Never-resolving promises keep both page sections in their loading state.
    apiMock.getJtCargoHealth.mockReturnValue(new Promise(() => {}));
    apiMock.getJtWarehouseProfiles.mockReturnValue(new Promise(() => {}));
    apiMock.getJtAddressMappings.mockReturnValue(new Promise(() => {}));
    render(<JtCargoSettingsPage />);

    expect(screen.getByText("jt_cargo_loading")).toBeInTheDocument();
    expect(screen.queryByText("jt_cargo_settings_off")).not.toBeInTheDocument();
  });

  it("reports a load error and retries on refresh", async () => {
    apiMock.getJtCargoHealth.mockRejectedValueOnce(new Error("offline"));
    render(<JtCargoSettingsPage />);

    expect(await screen.findByText("jt_cargo_load_failed")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "jt_cargo_refresh" }));
    expect(await screen.findByText("jt_cargo_settings_off")).toBeInTheDocument();
  });

  it("renders every health field once the read succeeds", async () => {
    apiMock.getJtCargoHealth.mockResolvedValue({
      enabled: true,
      pausedUntil: "2026-12-01T02:00:00.000Z",
      lastSuccessAt: "2026-11-30T08:00:00.000Z",
      lastError: "gateway timeout",
      counts: { due: 3, unknownScans: 2 },
    });
    render(<JtCargoSettingsPage />);

    expect(await screen.findByText("jt_cargo_enabled")).toBeInTheDocument();
    expect(screen.getByText("jt_cargo_last_success: 2026-11-30T08:00:00.000Z")).toBeInTheDocument();
    expect(screen.getByText("jt_cargo_last_error: gateway timeout")).toBeInTheDocument();
    expect(screen.getByText("jt_cargo_due: 3")).toBeInTheDocument();
    expect(screen.getByText("jt_cargo_unknown_scans: 2")).toBeInTheDocument();
    expect(screen.getByText("jt_cargo_paused_until: 2026-12-01T02:00:00.000Z")).toBeInTheDocument();
  });

  it("renders cost health separately without changing trace health", async () => {
    apiMock.getJtCargoHealth.mockResolvedValue({ ...OFF_HEALTH, cost: {
      enabled: true, pausedUntil: "2026-12-01T02:00:00Z", lastSuccessAt: "2026-12-01T01:00:00Z", lastError: "quote unavailable",
      counts: { pending: 2, unconfigured: 3, unmapped: 4, unavailable: 5 },
    } });
    render(<JtCargoSettingsPage />);
    expect(await screen.findByText("jt_cargo_settings_off")).toBeInTheDocument();
    const section = screen.getByRole("region", { name: "jt_cost_health" });
    const cost = within(section);
    expect(cost.getByText("jt_cost_enabled")).toBeInTheDocument();
    for (const text of ["jt_cost_last_success: 2026-12-01T01:00:00Z", "jt_cost_last_error: quote unavailable", "jt_cost_paused_until: 2026-12-01T02:00:00Z", "jt_cost_pending: 2", "jt_cost_unconfigured: 3", "jt_cost_unmapped: 4", "jt_cost_unavailable: 5"]) {
      expect(cost.getByText(text)).toBeInTheDocument();
    }
  });

  it("keeps the trace health visible if maintenance loading fails, with an actionable retry", async () => {
    apiMock.getJtWarehouseProfiles.mockRejectedValueOnce(new Error("offline"));
    render(<JtCargoSettingsPage />);
    expect(await screen.findByText("jt_cost_maintenance_failed")).toBeInTheDocument();
    expect(screen.getByText("jt_cargo_settings_off")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "jt_cargo_refresh" }));
    await waitFor(() => expect(screen.queryByText("jt_cost_maintenance_failed")).not.toBeInTheDocument());
  });

  it("shows unconfigured Davao and saves only whitelisted profile inputs using warehouseId", async () => {
    apiMock.getJtWarehouseProfiles.mockResolvedValue([PROFILE]);
    render(<JtCargoSettingsPage />);
    expect(await screen.findByText("Davao")).toBeInTheDocument();
    expect(screen.getByText("UNCONFIGURED")).toBeInTheDocument();
    expect(screen.queryByText("must-not-leak")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "jt_cost_edit Davao" }));
    const dialog = screen.getByRole("dialog", { name: "jt_cost_profile_edit" });
    expect(within(dialog).queryByLabelText(/credential|privateKey|apiAccount|password/i)).not.toBeInTheDocument();
    await userEvent.selectOptions(within(dialog).getByLabelText("jt_cost_profile_status"), "ACTIVE");
    await userEvent.click(within(dialog).getByRole("button", { name: "jt_cost_save" }));
    await waitFor(() => expect(apiMock.updateJtWarehouseProfile).toHaveBeenCalledWith("wh-1", {
      status: "ACTIVE", currency: "PHP", paymentType: 1, expressType: "GMA", deliveryType: "DOOR", goodsType: "HOME",
      sendProvince: "DAVAO DEL SUR", sendCity: "DAVAO", sendArea: "BUHANGIN",
    }));
    await waitFor(() => expect(apiMock.getJtWarehouseProfiles).toHaveBeenCalledTimes(2));
  });

  it("keeps a nullable unconfigured profile editable and omits its empty optional inputs", async () => {
    apiMock.getJtWarehouseProfiles.mockResolvedValue([{
      ...PROFILE,
      paymentType: null,
      expressType: null,
      deliveryType: null,
      goodsType: null,
      sendProvince: null,
      sendCity: null,
      sendArea: null,
    }]);
    render(<JtCargoSettingsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "jt_cost_edit Davao" }));
    const dialog = screen.getByRole("dialog", { name: "jt_cost_profile_edit" });
    expect(within(dialog).getByLabelText("jt_cost_send_city")).toHaveValue("");
    await userEvent.click(within(dialog).getByRole("button", { name: "jt_cost_save" }));
    await waitFor(() => expect(apiMock.updateJtWarehouseProfile).toHaveBeenCalledWith("wh-1", {
      status: "UNCONFIGURED",
      currency: "PHP",
    }));
  });

  it("closes the editor after a successful save and treats a failed list refresh as non-blocking", async () => {
    apiMock.getJtWarehouseProfiles
      .mockResolvedValueOnce([PROFILE])
      .mockRejectedValueOnce(new Error("refresh failed"));
    render(<JtCargoSettingsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "jt_cost_edit Davao" }));
    const dialog = screen.getByRole("dialog", { name: "jt_cost_profile_edit" });
    await userEvent.click(within(dialog).getByRole("button", { name: "jt_cost_save" }));
    await waitFor(() => expect(apiMock.updateJtWarehouseProfile).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "jt_cost_profile_edit" })).not.toBeInTheDocument());
    expect(await screen.findByText("jt_cost_saved_refresh_failed")).toBeInTheDocument();
    expect(screen.queryByText("jt_cost_save_failed")).not.toBeInTheDocument();
  });

  it("rejects a mapping with a PSGC barangay but no J&T area before calling the API", async () => {
    render(<JtCargoSettingsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "jt_cost_mapping_add" }));
    const dialog = screen.getByRole("dialog", { name: "jt_cost_mapping_edit" });
    for (const [label, value] of [["jt_cost_psgc_province", "Metro Manila"], ["jt_cost_psgc_city", "Quezon City"], ["jt_cost_psgc_barangay", "Kamuning"], ["jt_cost_jt_province", "METRO-MANILA"], ["jt_cost_jt_city", "QUEZON"]]) {
      await userEvent.type(within(dialog).getByLabelText(label), value);
    }
    await userEvent.click(within(dialog).getByRole("button", { name: "jt_cost_save" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("jt_cost_area_required");
    expect(apiMock.saveJtAddressMapping).not.toHaveBeenCalled();
    await userEvent.type(within(dialog).getByLabelText("jt_cost_jt_area"), "KAMUNING");
    await userEvent.click(within(dialog).getByRole("button", { name: "jt_cost_save" }));
    await waitFor(() => expect(apiMock.saveJtAddressMapping).toHaveBeenCalledWith({
      psgcProvince: "Metro Manila", psgcCity: "Quezon City", psgcBarangay: "Kamuning", jtProvince: "METRO-MANILA", jtCity: "QUEZON", jtArea: "KAMUNING", status: "MANUAL_VERIFIED",
    }, undefined));
  });

  it("edits a mapping by id, preserves its real enum and strips psgcKey and metadata", async () => {
    apiMock.getJtAddressMappings.mockResolvedValue([MAPPING]);
    render(<JtCargoSettingsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "jt_cost_edit Metro Manila · Quezon City · Kamuning" }));
    const dialog = screen.getByRole("dialog", { name: "jt_cost_mapping_edit" });
    expect(within(dialog).getByLabelText("jt_cost_mapping_status")).toHaveValue("AUTO_VERIFIED");
    await userEvent.click(within(dialog).getByRole("button", { name: "jt_cost_save" }));
    await waitFor(() => expect(apiMock.saveJtAddressMapping).toHaveBeenCalledWith({
      psgcProvince: "Metro Manila", psgcCity: "Quezon City", psgcBarangay: "Kamuning", jtProvince: "METRO-MANILA", jtCity: "QUEZON", jtArea: "KAMUNING", status: "AUTO_VERIFIED",
    }, "mapping-1"));
  });

  it("keeps the editor open with a save error instead of silently discarding input", async () => {
    apiMock.getJtWarehouseProfiles.mockResolvedValue([PROFILE]);
    apiMock.updateJtWarehouseProfile.mockRejectedValueOnce(new Error("save failed"));
    render(<JtCargoSettingsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "jt_cost_edit Davao" }));
    const dialog = screen.getByRole("dialog", { name: "jt_cost_profile_edit" });
    await userEvent.click(within(dialog).getByRole("button", { name: "jt_cost_save" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("jt_cost_save_failed");
    expect(within(dialog).getByLabelText("jt_cost_send_city")).toHaveValue("DAVAO");
  });

  it("uses empty placeholders when there is no timestamp, error or pause", async () => {
    render(<JtCargoSettingsPage />);

    expect(await screen.findByText("jt_cargo_last_success: jt_cargo_never")).toBeInTheDocument();
    expect(screen.getByText("jt_cargo_last_error: jt_cargo_none")).toBeInTheDocument();
    expect(screen.getByText("jt_cargo_paused_until: jt_cargo_not_paused")).toBeInTheDocument();
  });
});
