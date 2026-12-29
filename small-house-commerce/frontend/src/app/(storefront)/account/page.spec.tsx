import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn(),
  replace: vi.fn(),
  push: vi.fn(),
  listOrders: vi.fn(),
}));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: mocks.useAuth }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace, push: mocks.push }),
}));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  customerApi: { listOrders: mocks.listOrders },
}));

import AccountPage from "./page";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.useAuth.mockReturnValue({
    status: "authed",
    account: { id: "customer-1", name: "Ana", email: "ana@example.com", phone: null },
    saveProfile: vi.fn(),
    logout: vi.fn(),
  });
  mocks.listOrders.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 10 });
});

describe("account page empty orders", () => {
  it("sends Start shopping to Best Sellers", async () => {
    render(<AccountPage />);

    expect(
      await screen.findByRole("link", { name: "Start shopping" }),
    ).toHaveAttribute("href", "/collections/best-sellers");
  });
});
