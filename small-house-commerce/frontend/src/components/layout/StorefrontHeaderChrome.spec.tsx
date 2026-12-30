import { fireEvent, render, screen } from "@testing-library/react";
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
    expect(wrapper).not.toHaveAttribute("data-header-theme");
  });

  it("hides the cart header on mobile while keeping the desktop one", () => {
    pathState.current = "/cart";
    render(
      <StorefrontHeaderChrome>
        <header data-testid="chrome-header" />
      </StorefrontHeaderChrome>,
    );

    const wrapper = screen.getByTestId("chrome-header").parentElement!;
    expect(wrapper).not.toHaveAttribute("data-checkout-header");
    expect(wrapper).toHaveClass("hidden", "lg:block");
  });

  it("hides the header on the payment return page", () => {
    pathState.current = "/payment-return/PH100105";
    render(
      <StorefrontHeaderChrome>
        <header data-testid="chrome-header" />
      </StorefrontHeaderChrome>,
    );

    const wrapper = screen.getByTestId("chrome-header").parentElement!;
    expect(wrapper).toHaveClass("hidden");
    expect(wrapper).not.toHaveClass("lg:block");
    expect(wrapper).not.toHaveAttribute("data-checkout-header");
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
    expect(wrapper).not.toHaveAttribute("data-header-theme");
  });

  it("condenses only product detail pages once the shopper scrolls", () => {
    pathState.current = "/products/chair";
    render(
      <StorefrontHeaderChrome>
        <header data-testid="chrome-header" />
      </StorefrontHeaderChrome>,
    );
    const wrapper = screen.getByTestId("chrome-header").parentElement!;
    expect(wrapper).toHaveAttribute("data-header-condensed", "false");

    Object.defineProperty(window, "scrollY", { value: 200, configurable: true });
    fireEvent.scroll(window);
    expect(wrapper).toHaveAttribute("data-header-condensed", "true");

    Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
    fireEvent.scroll(window);
    expect(wrapper).toHaveAttribute("data-header-condensed", "false");
  });

  it("never condenses other pages", () => {
    pathState.current = "/collections/chairs";
    render(
      <StorefrontHeaderChrome>
        <header data-testid="chrome-header" />
      </StorefrontHeaderChrome>,
    );
    const wrapper = screen.getByTestId("chrome-header").parentElement!;
    expect(wrapper).not.toHaveAttribute("data-header-condensed");

    Object.defineProperty(window, "scrollY", { value: 400, configurable: true });
    fireEvent.scroll(window);
    expect(wrapper).not.toHaveAttribute("data-header-condensed");
  });
});
