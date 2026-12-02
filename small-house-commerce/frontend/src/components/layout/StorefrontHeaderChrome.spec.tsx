import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StorefrontHeaderChrome } from "./StorefrontHeaderChrome";

const pathState = vi.hoisted(() => ({ current: "/" }));

vi.mock("next/navigation", () => ({
  usePathname: () => pathState.current,
}));

describe("StorefrontHeaderChrome", () => {
  it("hides the header on mobile checkout while keeping the desktop one", () => {
    pathState.current = "/checkout";
    render(
      <StorefrontHeaderChrome>
        <header data-testid="chrome-header" />
      </StorefrontHeaderChrome>,
    );

    const wrapper = screen.getByTestId("chrome-header").parentElement!;
    expect(wrapper).toHaveAttribute("data-checkout-header", "true");
    expect(wrapper).toHaveClass("hidden", "lg:block");
  });

  it("keeps the regular header on storefront pages", () => {
    pathState.current = "/products/chair";
    render(
      <StorefrontHeaderChrome>
        <header data-testid="chrome-header" />
      </StorefrontHeaderChrome>,
    );

    const wrapper = screen.getByTestId("chrome-header").parentElement!;
    expect(wrapper).not.toHaveAttribute("data-checkout-header");
    expect(wrapper).not.toHaveClass("hidden");
  });
});
