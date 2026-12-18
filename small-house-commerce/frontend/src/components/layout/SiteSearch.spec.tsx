import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type Product } from "@/lib/api";
import { cardTestProduct } from "@/test/product-card-fixtures";
import { SiteSearch } from "./SiteSearch";

const push = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

vi.mock("@/lib/api", () => ({
  api: { getProducts: vi.fn() },
}));

const getProducts = vi.mocked(api.getProducts);

function page(items: Product[]) {
  return { items, total: items.length, page: 1, pageSize: 6 };
}

function openWithTerm(term = "chair") {
  const input = screen.getByRole("combobox", { name: "Search products" });
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: term } });
  return input;
}

// Every suggestion-panel state (loading, empty, results) must expose a
// clickable path to /search. The old panel rendered plain text while loading
// and for no matches, so tapping the apparent "search" row did nothing.
describe("SiteSearch results navigation", () => {
  beforeEach(() => {
    push.mockReset();
    getProducts.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("keeps a See all results action visible while suggestions load", () => {
    getProducts.mockReturnValue(new Promise(() => {}));
    render(<SiteSearch />);

    openWithTerm("chair");

    expect(screen.getByText("Searching…")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /see all results for .*chair/i }));
    expect(push).toHaveBeenCalledWith("/search?q=chair");
  });

  it("navigates from the empty state instead of showing inert text", async () => {
    getProducts.mockResolvedValue(page([]));
    render(<SiteSearch />);

    openWithTerm("chair");

    await waitFor(() => expect(screen.getByText("No matches found.")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /see all results for .*chair/i }));
    expect(push).toHaveBeenCalledWith("/search?q=chair");
  });

  it("keeps the See all results action with product suggestions", async () => {
    getProducts.mockResolvedValue(page([cardTestProduct({ name: "ErgoRock Chair" })]));
    render(<SiteSearch />);

    openWithTerm("chair");

    await waitFor(() => expect(screen.getByText("ErgoRock Chair")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /see all results for .*chair/i }));
    expect(push).toHaveBeenCalledWith("/search?q=chair");
  });

  it("submits the form to /search even when there are no matches", async () => {
    getProducts.mockResolvedValue(page([]));
    render(<SiteSearch />);

    const input = openWithTerm("chair");
    await waitFor(() => expect(screen.getByText("No matches found.")).toBeInTheDocument());

    fireEvent.submit(input.closest("form")!);
    expect(push).toHaveBeenCalledWith("/search?q=chair");
  });
});
