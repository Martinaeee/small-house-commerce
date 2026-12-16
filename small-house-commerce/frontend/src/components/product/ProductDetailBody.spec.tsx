import { act, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HIDDEN_FEATURE_PREFIX } from "@/lib/feature-lines";
import { DETAIL_CAROUSEL_AUTO_ROTATE_MS } from "./DetailCarousel";
import { ProductDetailBody, ProductDetailMedia } from "./ProductDetailBody";

const blocks = [
  { type: "IMAGE" as const, url: "/a.jpg", altText: "A" },
  { type: "IMAGE" as const, url: "/b.jpg", altText: "B" },
];

describe("ProductDetailBody", () => {
  it("renders the Why You’ll Love It highlights by default", () => {
    render(<ProductDetailBody features={"Folds flat\nLocking frame"} blocks={blocks} />);

    expect(
      screen.getByRole("heading", { name: "Why You’ll Love It" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Folds flat")).toBeInTheDocument();
    expect(screen.getByText("Locking frame")).toBeInTheDocument();
    expect(screen.getByAltText("A")).toBeInTheDocument();
  });

  it("hides the whole block when the module switch is off", () => {
    render(
      <ProductDetailBody
        features={"Folds flat\nLocking frame"}
        highlightsVisible={false}
        blocks={blocks}
      />,
    );

    expect(
      screen.queryByRole("heading", { name: "Why You’ll Love It" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Folds flat")).not.toBeInTheDocument();
    expect(screen.getByAltText("A")).toBeInTheDocument();
  });

  it("renders only the bullets that are not hidden", () => {
    render(
      <ProductDetailBody
        features={`Folds flat\n${HIDDEN_FEATURE_PREFIX}Internal note\nLocking frame`}
        blocks={blocks}
      />,
    );

    expect(screen.getByText("Folds flat")).toBeInTheDocument();
    expect(screen.getByText("Locking frame")).toBeInTheDocument();
    expect(screen.queryByText("Internal note")).not.toBeInTheDocument();
    expect(screen.queryByText(/\[hidden\]/)).not.toBeInTheDocument();
  });

  it("drops the block when every bullet is hidden", () => {
    render(
      <ProductDetailBody
        features={`${HIDDEN_FEATURE_PREFIX}Folds flat`}
        blocks={blocks}
      />,
    );

    expect(
      screen.queryByRole("heading", { name: "Why You’ll Love It" }),
    ).not.toBeInTheDocument();
    expect(screen.getByAltText("A")).toBeInTheDocument();
  });

  it("leaves the description card unchanged", () => {
    render(<ProductDetailBody description="A compact table." features="Folds flat" />);

    const description = screen.getByRole("heading", { name: "Description" }).parentElement!;
    expect(description).toHaveClass("border", "rounded-lg", "bg-card");
    expect(screen.getByText("A compact table.")).toBeVisible();
  });

  it("renders the highlights frameless and directly above the detail media", () => {
    const { container } = render(
      <ProductDetailBody description="A compact table." features="Folds flat" blocks={blocks} />,
    );

    const heading = screen.getByRole("heading", { name: "Why You’ll Love It" });
    const highlightBlock = heading.parentElement!;
    expect(highlightBlock.className).not.toContain("border");
    expect(highlightBlock.className).not.toContain("bg-card");
    expect(highlightBlock.className).not.toContain("rounded");

    const media = container.querySelector("img[data-detail-index]")!;
    expect(highlightBlock.parentElement!.contains(media)).toBe(true);
    expect(highlightBlock.parentElement!.className).not.toContain("gap-");
  });

  it("renders nothing when the product has no description, visible feature or detail media", () => {
    const { container } = render(
      <ProductDetailBody
        features={`${HIDDEN_FEATURE_PREFIX}Folds flat`}
        highlightsVisible={false}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});

describe("ProductDetailMedia", () => {
  it("keeps phones seamless: no gaps, frames or corner clipping on the media", () => {
    const { container } = render(
      <ProductDetailMedia blocks={blocks} fullBleed />,
    );

    const stack = container.firstElementChild as HTMLElement;
    expect(stack.className).toContain("flex-col");
    expect(stack.className).not.toMatch(/(^|\s)gap-/);
    expect(stack.className).not.toContain("rounded-2xl");
    expect(stack.className).not.toMatch(/(^|\s)max-w-\[880px\]/);

    const cards = container.querySelectorAll('[data-testid="detail-media-card"]');
    expect(cards).toHaveLength(2);
    for (const card of cards) {
      expect(card.className).not.toMatch(/(^|\s)rounded-/);
      expect(card.className).not.toMatch(/(^|\s)overflow-hidden/);
    }

    const images = container.querySelectorAll("img");
    expect(images).toHaveLength(2);
    for (const image of images) {
      expect(image.className).toContain("-mx-4");
      expect(image.className).toContain("sm:mx-0");
      expect(image.className).not.toContain("border");
      expect(image.className).not.toContain("rounded");
      expect(image.getAttribute("sizes")).toBe("(min-width: 1024px) 880px, 100vw");
    }
  });

  it("centers desktop detail media in an 880px catalog column with 10px cards", () => {
    const { container } = render(<ProductDetailMedia blocks={blocks} />);

    const stack = container.firstElementChild as HTMLElement;
    expect(stack.className).toContain("mx-auto");
    expect(stack.className).toContain("lg:max-w-[880px]");
    expect(stack.className).toContain("lg:gap-2.5");

    const cards = container.querySelectorAll('[data-testid="detail-media-card"]');
    expect(cards).toHaveLength(2);
    for (const card of cards) {
      expect(card.className).toContain("lg:rounded-2xl");
      expect(card.className).toContain("lg:overflow-hidden");
    }

    const image = container.querySelector("img")!;
    expect(image.className).toContain("w-full");
    expect(image.className).not.toContain("-mx-4");
    expect(image.className).not.toContain("border");
    expect(image.className).not.toContain("rounded");
    expect(image.getAttribute("sizes")).toBe("(min-width: 1024px) 880px, 100vw");
  });

  it("renders detail videos as silent looping teasers", () => {
    render(
      <ProductDetailMedia
        blocks={[{ type: "VIDEO", url: "/demo.mp4", altText: "Demo" }]}
      />,
    );

    const video = screen.getByLabelText("Demo");
    expect(video.tagName).toBe("VIDEO");
    expect(video).toHaveAttribute("data-video-mode", "TEASER");
    expect(video).toHaveAttribute("loop");
    expect((video as HTMLVideoElement).muted).toBe(true);
    expect(video).not.toHaveAttribute("controls");
  });
});

describe("ProductDetailMedia carousel groups", () => {
  it("renders consecutive grouped blocks as one swipeable carousel module", () => {
    const { container } = render(
      <ProductDetailMedia
        blocks={[
          { type: "IMAGE", url: "a.jpg", altText: "A", groupKey: "set" },
          { type: "IMAGE", url: "b.jpg", altText: "B", groupKey: "set" },
        ]}
        fullBleed
      />,
    );

    const carousel = container.querySelector('[data-testid="detail-carousel"]') as HTMLElement;
    expect(carousel).not.toBeNull();
    expect(within(carousel).getAllByRole("button", { name: /Go to detail image \d/ })).toHaveLength(2);
    expect(carousel.querySelectorAll("[data-carousel-slide]")).toHaveLength(2);
    expect(carousel.className).toContain("-mx-4");
    const card = container.querySelector('[data-testid="detail-media-card"]') as HTMLElement;
    expect(card).not.toBeNull();
    expect(card.className).toContain("lg:rounded-2xl");
    expect(carousel.querySelector("img")!.getAttribute("sizes")).toBe(
      "(min-width: 1024px) 880px, 100vw",
    );
  });

  it("keeps ungrouped neighbours as plain media beside the carousel", () => {
    const { container } = render(
      <ProductDetailMedia
        blocks={[
          { type: "IMAGE", url: "a.jpg", altText: "A" },
          { type: "IMAGE", url: "b.jpg", altText: "B", groupKey: "set" },
          { type: "IMAGE", url: "c.jpg", altText: "C", groupKey: "set" },
        ]}
      />,
    );

    expect(container.querySelectorAll('[data-testid="detail-carousel"]')).toHaveLength(1);
    expect(container.querySelectorAll("img[data-detail-index]")).toHaveLength(1);
    expect(screen.getByAltText("A")).toBeInTheDocument();
  });
});

describe("DetailCarousel auto-rotation", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const groupedBlocks = [
    { type: "IMAGE" as const, url: "a.jpg", altText: "A", groupKey: "set" },
    { type: "IMAGE" as const, url: "b.jpg", altText: "B", groupKey: "set" },
    { type: "IMAGE" as const, url: "c.jpg", altText: "C", groupKey: "set" },
  ];

  it("advances grouped detail slides automatically and loops back to the first", () => {
    vi.useFakeTimers();
    const { container } = render(<ProductDetailMedia blocks={groupedBlocks} />);
    const carousel = container.querySelector('[data-testid="detail-carousel"]') as HTMLElement;
    const dots = within(carousel).getAllByRole("button", { name: /Go to detail image \d/ });
    expect(dots[0]).toHaveAttribute("aria-current", "true");

    act(() => {
      vi.advanceTimersByTime(DETAIL_CAROUSEL_AUTO_ROTATE_MS - 1);
    });
    expect(dots[0]).toHaveAttribute("aria-current", "true");

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(dots[1]).toHaveAttribute("aria-current", "true");

    act(() => {
      vi.advanceTimersByTime(DETAIL_CAROUSEL_AUTO_ROTATE_MS);
    });
    expect(dots[2]).toHaveAttribute("aria-current", "true");

    act(() => {
      vi.advanceTimersByTime(DETAIL_CAROUSEL_AUTO_ROTATE_MS);
    });
    expect(dots[0]).toHaveAttribute("aria-current", "true");
  });

  it("does not auto-rotate when the visitor prefers reduced motion", () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockReturnValue({
        matches: true,
        media: "(prefers-reduced-motion: reduce)",
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    );
    const { container } = render(<ProductDetailMedia blocks={groupedBlocks} />);
    const carousel = container.querySelector('[data-testid="detail-carousel"]') as HTMLElement;
    const dots = within(carousel).getAllByRole("button", { name: /Go to detail image \d/ });

    act(() => {
      vi.advanceTimersByTime(DETAIL_CAROUSEL_AUTO_ROTATE_MS * 3);
    });
    expect(dots[0]).toHaveAttribute("aria-current", "true");
  });
});

describe("ProductDetailMedia module heading and intro", () => {
  it("renders centered copy and the module media as one full-width phone block", () => {
    const { container } = render(
      <ProductDetailMedia
        fullBleed
        blocks={[
          { type: "IMAGE", url: "a.jpg", altText: "A" },
          { type: "IMAGE", url: "b.jpg", altText: "B", heading: "Real customer reviews", intro: "What buyers say." },
        ]}
      />,
    );

    const intros = container.querySelectorAll('[data-testid="detail-module-intro"]');
    expect(intros).toHaveLength(1);
    const intro = intros[0] as HTMLElement;
    expect(intro).toHaveClass("text-center");
    expect(within(intro).getByRole("heading", { name: "Real customer reviews" })).toBeInTheDocument();
    expect(within(intro).getByText("What buyers say.")).toBeInTheDocument();

    const moduleCard = intro.closest('[data-testid="detail-module"]') as HTMLElement;
    expect(moduleCard).not.toBeNull();
    expect(moduleCard).toHaveClass("overflow-hidden", "bg-card", "-mx-4", "w-[calc(100%+2rem)]");
    expect(moduleCard.className).toContain("sm:rounded-2xl");
    expect(within(moduleCard).getByAltText("B")).toBeInTheDocument();
    expect(moduleCard).not.toContainElement(screen.getByAltText("A"));

    // The image fills the full-width module without breaking out a second time.
    expect(within(moduleCard).getByAltText("B").className).toContain("w-full");
    expect(within(moduleCard).getByAltText("B").className).not.toContain("-mx-4");
    expect(screen.getByAltText("A").className).toContain("-mx-4");
  });

  it("prints one card with copy and the carousel group it introduces", () => {
    const { container } = render(
      <ProductDetailMedia
        blocks={[
          { type: "IMAGE", url: "a.jpg", altText: "A", groupKey: "set", heading: "Trusted by families", intro: "Slide through real reviews." },
          { type: "IMAGE", url: "b.jpg", altText: "B", groupKey: "set", heading: "Duplicate" },
        ]}
      />,
    );

    const intros = container.querySelectorAll('[data-testid="detail-module-intro"]');
    expect(intros).toHaveLength(1);
    const moduleCard = intros[0]!.closest('[data-testid="detail-module"]') as HTMLElement;
    expect(moduleCard).not.toBeNull();
    expect(moduleCard.querySelector('[data-testid="detail-carousel"]')).not.toBeNull();
    expect(within(intros[0] as HTMLElement).getByText("Trusted by families")).toBeInTheDocument();
    expect(within(intros[0] as HTMLElement).getByText("Slide through real reviews.")).toBeInTheDocument();
    expect(screen.queryByText("Duplicate")).not.toBeInTheDocument();
  });

  it("adds no copy block when the module has neither heading nor intro", () => {
    const { container } = render(<ProductDetailMedia blocks={blocks} />);
    expect(container.querySelector('[data-testid="detail-module-intro"]')).toBeNull();
  });
});
