import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { PriceBox } from "./PriceBox";

describe("PriceBox PDP presentation", () => {
  it("can force the current price into the sale red on the product page", () => {
    render(<PriceBox price={4699} compareAtPrice={null} size="lg" forceSaleColor />);

    const price = screen.getByTestId("price");
    expect(price).toHaveTextContent("₱4,699.00");
    expect(price).toHaveClass("text-sale");
    expect(price).not.toHaveClass("text-ink");
  });

  it("keeps the struck-through compare-at price muted when the current price is red", () => {
    render(<PriceBox price={4699} compareAtPrice={5999} showDiscountBadge={false} forceSaleColor />);

    expect(screen.getByTestId("price")).toHaveClass("text-sale");
    expect(screen.getByText("₱5,999.00")).toHaveClass("line-through", "text-ink-muted");
  });

  it("can hide only the percentage badge while retaining the struck-through compare-at price", () => {
    render(<PriceBox price={1699} compareAtPrice={1999} showDiscountBadge={false} />);
    expect(screen.getByTestId("price")).toHaveTextContent("₱1,699.00");
    expect(screen.getByText("₱1,999.00")).toHaveClass("line-through");
    expect(screen.queryByText(/% OFF/)).toBeNull();
  });
  it("keeps the real price, compare-at, percentage and saving in one wrapping price group", () => {
    render(<PriceBox price={2599} compareAtPrice={2999} size="lg" showSavings />);
    const price = screen.getByTestId("price");
    const group = price.parentElement!;
    expect(price).toHaveClass("text-2xl", "whitespace-nowrap");
    expect(group).toHaveClass("flex-wrap");
    expect(group).toContainElement(screen.getByText("₱2,999.00"));
    expect(group).toContainElement(screen.getByText("13% OFF"));
    expect(group).toContainElement(screen.getByText("Save ₱400.00"));
  });

  it("recalculates every discount value when the selected SKU price changes", () => {
    const { rerender } = render(<PriceBox price={2599} compareAtPrice={2999} size="lg" showSavings />);
    rerender(<PriceBox price={2199} compareAtPrice={2999} size="lg" showSavings />);
    expect(screen.getByTestId("price")).toHaveTextContent("₱2,199.00");
    expect(screen.getByText("27% OFF")).toBeVisible();
    expect(screen.getByText("Save ₱800.00")).toBeVisible();
    expect(screen.queryByText("Save ₱400.00")).toBeNull();
  });

  it.each([null, undefined, 100, 80])("never invents a discount for compareAtPrice=%s", compareAtPrice => {
    render(<PriceBox price={100} compareAtPrice={compareAtPrice} size="lg" showSavings />);
    expect(screen.getByTestId("price")).toHaveTextContent("₱100.00");
    expect(screen.queryByText(/OFF|Save/)).toBeNull();
    expect(document.querySelector(".line-through")).toBeNull();
  });

  it("keeps zero-price savings truthful and hides the entire group when price is unresolved", () => {
    const { rerender, container } = render(<PriceBox price={0} compareAtPrice={100} size="lg" showSavings />);
    expect(screen.getByText("100% OFF")).toBeVisible();
    expect(screen.getByText("Save ₱100.00")).toBeVisible();
    rerender(<PriceBox price={null} compareAtPrice={100} size="lg" showSavings />);
    expect(container).toBeEmptyDOMElement();
  });

  it("leaves the shared default size and sticky mobile discount rule unchanged", () => {
    render(<PriceBox price={100} compareAtPrice={200} hideDiscountBadgeOnMobile />);
    expect(screen.getByTestId("price")).toHaveClass("text-lg");
    expect(screen.getByText("50% OFF")).toHaveClass("hidden", "sm:inline");
    expect(screen.queryByText(/Save/)).toBeNull();
  });

  it("turns a discounted price red only when the caller opts in and a discount is live", () => {
    const { rerender } = render(<PriceBox price={100} compareAtPrice={200} saleHighlight />);
    expect(screen.getByTestId("price")).toHaveClass("text-sale");
    expect(screen.getByTestId("price")).not.toHaveClass("text-ink");
    rerender(<PriceBox price={100} compareAtPrice={200} />);
    expect(screen.getByTestId("price")).toHaveClass("text-ink");
    expect(screen.getByTestId("price")).not.toHaveClass("text-sale");
    // An undiscounted price stays ink even when the caller opted in.
    rerender(<PriceBox price={200} saleHighlight />);
    expect(screen.getByTestId("price")).toHaveClass("text-ink");
    expect(screen.getByTestId("price")).not.toHaveClass("text-sale");
  });
});
