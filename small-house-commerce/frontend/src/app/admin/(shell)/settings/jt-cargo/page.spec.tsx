import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import JtCargoSettingsPage from "./page";

const apiMock = vi.hoisted(() => ({
  getJtCargoHealth: vi.fn(),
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
};

beforeEach(() => {
  vi.resetAllMocks();
  apiMock.getJtCargoHealth.mockResolvedValue(OFF_HEALTH);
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
    // A never-resolving promise keeps the page in its loading state.
    apiMock.getJtCargoHealth.mockReturnValue(new Promise(() => {}));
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

  it("uses empty placeholders when there is no timestamp, error or pause", async () => {
    render(<JtCargoSettingsPage />);

    expect(await screen.findByText("jt_cargo_last_success: jt_cargo_never")).toBeInTheDocument();
    expect(screen.getByText("jt_cargo_last_error: jt_cargo_none")).toBeInTheDocument();
    expect(screen.getByText("jt_cargo_paused_until: jt_cargo_not_paused")).toBeInTheDocument();
  });
});
