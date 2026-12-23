import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProductImage } from "@/lib/api";
import { optimizedUploadImage, optimizedUploadImageSrcSet, COLUMN_IMAGE_WIDTHS } from "@/lib/image-url";
import { ProductGallery, GALLERY_AUTO_ROTATE_MS } from "./ProductGallery";
import { installDesktopViewport } from "@/test/desktop-viewport";

const media: ProductImage[] = [
  {
    id: "image-1",
    url: "/one.jpg",
    type: "IMAGE",
    altText: "First image",
    sortOrder: 0,
  },
  {
    id: "video-1",
    url: "/demo.mp4",
    type: "VIDEO",
    altText: "Demo video",
    sortOrder: 1,
  },
  {
    id: "image-2",
    url: "/two.jpg",
    type: "IMAGE",
    altText: "Second image",
    sortOrder: 2,
  },
];

function Harness() {
  const [active, setActive] = useState(0);
  return (
    <ProductGallery
      images={media}
      active={active}
      onSelect={setActive}
      onOpenLightbox={vi.fn()}
    />
  );
}

function AutoHarness({
  images,
  paused = false,
}: {
  images: ProductImage[];
  paused?: boolean;
}) {
  const [active, setActive] = useState(0);
  return (
    <>
      <output data-testid="active-media">{active}</output>
      <ProductGallery
        images={images}
        active={active}
        paused={paused}
        onSelect={setActive}
        onOpenLightbox={vi.fn()}
      />
    </>
  );
}

const photos: ProductImage[] = Array.from({ length: 3 }, (_, index) => ({
  ...media[0],
  id: `photo-${index}`,
  url: `/photo-${index}.jpg`,
  altText: `Photo ${index + 1}`,
  sortOrder: index,
}));

function giveTrackSize(track: HTMLElement, width = 300) {
  Object.defineProperty(track, "clientWidth", {
    configurable: true,
    value: width,
  });
  Object.defineProperty(track, "scrollLeft", {
    configurable: true,
    writable: true,
    value: 0,
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ProductGallery video", () => {
  it("hides only the stage play badge while the video is playing", () => {
    render(<ProductGallery images={media} active={1} onSelect={vi.fn()} onOpenLightbox={vi.fn()} />);
    const stage = screen.getByRole("button", { name: "Open media 2" });
    const video = stage.querySelector("video") as HTMLVideoElement;
    const thumb = screen.getByRole("button", { name: "View media 2" });
    expect(stage).toHaveTextContent("▶");

    fireEvent.playing(video);
    expect(stage).not.toHaveTextContent("▶");
    expect(thumb).toHaveTextContent("▶");

    fireEvent.pause(video);
    expect(stage).toHaveTextContent("▶");
    fireEvent.playing(video);
    expect(stage).not.toHaveTextContent("▶");
    fireEvent.ended(video);
    expect(stage).toHaveTextContent("▶");
    fireEvent.playing(video);
    fireEvent.error(video);
    expect(stage).toHaveTextContent("▶");
  });

  it("restores the badge when a video is selected again before playback starts", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "View media 2" }));
    const stage = screen.getByRole("button", { name: "Open media 2" });
    fireEvent.playing(stage.querySelector("video") as HTMLVideoElement);
    expect(stage).not.toHaveTextContent("▶");
    await user.click(screen.getByRole("button", { name: "View media 1" }));
    await user.click(screen.getByRole("button", { name: "View media 2" }));
    expect(stage).toHaveTextContent("▶");
  });

  it("does not autoplay the active gallery video", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole("button", { name: "View media 2" }));

    const stage = screen.getByRole("button", { name: "Open media 2" });
    const video = stage.querySelector("video") as HTMLVideoElement;
    expect(video).toHaveAttribute("src", "/demo.mp4");
    expect(video).not.toHaveAttribute("autoplay");
    expect(video).toHaveProperty("muted", true);
    expect(stage).toHaveTextContent("▶");
  });

  it("loads only the active video and keeps mixed-media indices stable", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const videoThumb = screen.getByRole("button", { name: "View media 2" });
    expect(document.querySelectorAll("video")).toHaveLength(0);

    await user.click(videoThumb);

    const stageVideo = document.querySelector<HTMLVideoElement>(
      'video[data-video-mode="TEASER"]',
    );
    expect(stageVideo).not.toBeNull();
    expect(stageVideo).toHaveAccessibleName("Demo video");
    expect(document.querySelectorAll("video")).toHaveLength(1);
    expect(videoThumb.querySelector("video")).toBeNull();
    expect(screen.getByRole("button", { name: "View media 2" })).toHaveClass(
      "border-cta",
    );
  });
});

describe("ProductGallery phone presentation", () => {
  it("runs the swipe track edge to edge with no frame around the media", () => {
    render(<Harness />);

    const track = screen.getByRole("group", { name: "Product media" });
    const root = screen.getByTestId("product-gallery");
    expect(root.className).toMatch(/-mx-4/);
    expect(root.className).toMatch(/sm:mx-0/);
    expect(track.className).toMatch(/snap-x/);
    expect(track.className).toMatch(/overflow-x-auto/);

    const firstSlide = screen.getByRole("button", { name: "Open media 1" });
    expect(firstSlide.classList.contains("border")).toBe(false);
    expect(firstSlide.classList.contains("rounded-lg")).toBe(false);
  });

  it("shows the thumbnail strip under the phone gallery with compact tiles", async () => {
    installDesktopViewport(false);
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const many = Array.from({ length: 3 }, (_, index) => ({ ...media[0], id: `photo-${index}`, sortOrder: index }));
    render(<ProductGallery images={many} active={0} onSelect={onSelect} onOpenLightbox={vi.fn()} />);

    const strip = screen.getByTestId("gallery-thumbs");
    expect(strip).not.toHaveClass("hidden");
    expect(strip).toHaveClass("flex");
    const thumb = screen.getByRole("button", { name: "View media 2" });
    for (const cls of ["h-12", "w-12"]) {
      expect(thumb.classList.contains(cls)).toBe(true);
    }

    await user.click(thumb);
    expect(onSelect).toHaveBeenCalledWith(1);
  });

  it("shows a JD-style position counter over the phone gallery", () => {
    installDesktopViewport(false);
    const three = Array.from({ length: 3 }, (_, index) => ({ ...media[0], id: `photo-${index}`, sortOrder: index }));
    const { rerender } = render(<ProductGallery images={three} active={0} onSelect={vi.fn()} onOpenLightbox={vi.fn()} />);
    const counter = screen.getByTestId("gallery-counter");
    expect(counter).toHaveTextContent("1/3");
    // Phones only: the desktop gallery already shows position via its thumbs.
    expect(counter).toHaveClass("lg:hidden");

    rerender(<ProductGallery images={three} active={2} onSelect={vi.fn()} onOpenLightbox={vi.fn()} />);
    expect(screen.getByTestId("gallery-counter")).toHaveTextContent("3/3");
  });

  it("omits the counter when there is only one image", () => {
    installDesktopViewport(false);
    render(<ProductGallery images={[media[0]]} active={0} onSelect={vi.fn()} onOpenLightbox={vi.fn()} />);
    expect(screen.queryByTestId("gallery-counter")).toBeNull();
  });

  it("keeps the thumbnails compact on phones and full size from sm up", () => {
    render(<Harness />);

    const thumb = screen.getByRole("button", { name: "View media 1" });
    for (const cls of ["h-12", "w-12", "sm:h-20", "sm:w-20"]) {
      expect(thumb.classList.contains(cls)).toBe(true);
    }
  });
});

describe("ProductGallery auto-rotation", () => {
  it("advances through photos automatically and wraps back to the first", () => {
    vi.useFakeTimers();
    render(<AutoHarness images={photos} />);
    expect(screen.getByTestId("active-media")).toHaveTextContent("0");

    act(() => {
      vi.advanceTimersByTime(GALLERY_AUTO_ROTATE_MS - 1);
    });
    expect(screen.getByTestId("active-media")).toHaveTextContent("0");

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByTestId("active-media")).toHaveTextContent("1");

    act(() => {
      vi.advanceTimersByTime(GALLERY_AUTO_ROTATE_MS);
    });
    expect(screen.getByTestId("active-media")).toHaveTextContent("2");

    act(() => {
      vi.advanceTimersByTime(GALLERY_AUTO_ROTATE_MS);
    });
    expect(screen.getByTestId("active-media")).toHaveTextContent("0");
  });

  it("pauses while an overlay covers the gallery and resumes afterwards", () => {
    vi.useFakeTimers();
    const { rerender } = render(<AutoHarness images={photos} paused />);

    act(() => {
      vi.advanceTimersByTime(GALLERY_AUTO_ROTATE_MS * 3);
    });
    expect(screen.getByTestId("active-media")).toHaveTextContent("0");

    rerender(<AutoHarness images={photos} paused={false} />);
    act(() => {
      vi.advanceTimersByTime(GALLERY_AUTO_ROTATE_MS);
    });
    expect(screen.getByTestId("active-media")).toHaveTextContent("1");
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
    render(<AutoHarness images={photos} />);

    act(() => {
      vi.advanceTimersByTime(GALLERY_AUTO_ROTATE_MS * 3);
    });
    expect(screen.getByTestId("active-media")).toHaveTextContent("0");
  });

  it("leaves single-image galleries and an active video alone", () => {
    vi.useFakeTimers();
    render(<AutoHarness images={[photos[0]]} />);
    act(() => {
      vi.advanceTimersByTime(GALLERY_AUTO_ROTATE_MS * 2);
    });
    expect(screen.getByTestId("active-media")).toHaveTextContent("0");

    const onSelect = vi.fn();
    render(
      <ProductGallery
        images={media}
        active={1}
        onSelect={onSelect}
        onOpenLightbox={vi.fn()}
      />,
    );
    act(() => {
      vi.advanceTimersByTime(GALLERY_AUTO_ROTATE_MS * 2);
    });
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe("ProductGallery desktop thumbnails", () => {
  const many: ProductImage[] = Array.from({ length: 8 }, (_, index) => ({
    ...media[0],
    id: `photo-${index}`,
    url: `/image-${index}.jpg`,
    sortOrder: index,
  }));

  it("lets every thumbnail select its media without an overflow lightbox tile", async () => {
    installDesktopViewport(true);
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const open = vi.fn();
    render(<ProductGallery images={many} active={0} onSelect={onSelect} onOpenLightbox={open} />);

    expect(screen.getAllByRole("button", { name: /^View media / })).toHaveLength(8);
    expect(screen.queryByRole("button", { name: /View all/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "View media 8" }));
    expect(onSelect).toHaveBeenCalledWith(7);
    expect(open).not.toHaveBeenCalled();
  });

  it("scrolls the thumbnail strip in both directions without changing the selected media", async () => {
    installDesktopViewport(true);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(320);
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(696);
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const open = vi.fn();
    render(<ProductGallery images={many} active={0} onSelect={onSelect} onOpenLightbox={open} />);
    const track = screen.getByTestId("gallery-thumbs-track");
    Object.defineProperty(track, "scrollBy", {
      value: ({ left }: ScrollToOptions) => {
        track.scrollLeft = Math.max(0, Math.min(376, track.scrollLeft + (left ?? 0)));
        fireEvent.scroll(track);
      },
    });

    expect(screen.queryByRole("button", { name: "Scroll thumbnails left" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Scroll thumbnails right" }));
    expect(track.scrollLeft).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Scroll thumbnails right" }));
    expect(track.scrollLeft).toBe(376);
    expect(screen.queryByRole("button", { name: "Scroll thumbnails right" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View media 8" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Scroll thumbnails left" }));
    await user.click(screen.getByRole("button", { name: "Scroll thumbnails left" }));
    expect(track.scrollLeft).toBe(0);
    expect(screen.queryByRole("button", { name: "Scroll thumbnails left" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View media 1" })).toHaveFocus();
    expect(onSelect).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("reveals and highlights a selected thumbnail beyond the initial viewport", () => {
    installDesktopViewport(true);
    const props = { images: many, onSelect: vi.fn(), onOpenLightbox: vi.fn() };
    const { rerender } = render(<ProductGallery {...props} active={0} />);
    const track = screen.getByTestId("gallery-thumbs-track");
    giveTrackSize(track, 320);
    Object.defineProperty(track, "offsetLeft", { configurable: true, value: 20 });
    const last = screen.getByRole("button", { name: "View media 8" });
    Object.defineProperty(last, "offsetLeft", { configurable: true, value: 636 });
    Object.defineProperty(last, "offsetWidth", { configurable: true, value: 80 });

    rerender(<ProductGallery {...props} active={7} />);
    expect(track.scrollLeft).toBe(376);
    expect(last).toHaveClass("border-cta");
    expect(last).toHaveAttribute("aria-current", "true");
  });

  it("keeps the selected thumbnail visible when the desktop column narrows", () => {
    installDesktopViewport(true);
    let width = 800;
    let resize = () => {};
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(696);
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: ResizeObserverCallback) {
        resize = () => callback([], this as unknown as ResizeObserver);
      }
      observe() {}
      disconnect() {}
    });
    render(<ProductGallery images={many} active={7} onSelect={vi.fn()} onOpenLightbox={vi.fn()} />);
    const track = screen.getByTestId("gallery-thumbs-track");
    Object.defineProperty(track, "offsetLeft", { configurable: true, value: 0 });
    const last = screen.getByRole("button", { name: "View media 8" });
    Object.defineProperty(last, "offsetLeft", { configurable: true, value: 616 });
    Object.defineProperty(last, "offsetWidth", { configurable: true, value: 80 });

    act(() => { width = 320; resize(); });
    expect(track.scrollLeft).toBe(376);
  });

  it("only offers scroll arrows when the strip overflows, including after a resize", () => {
    installDesktopViewport(true);
    let width = 800;
    let resize = () => {};
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(696);
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: ResizeObserverCallback) {
        resize = () => callback([], this as unknown as ResizeObserver);
      }
      observe() {}
      disconnect() {}
    });
    const props = { onSelect: vi.fn(), onOpenLightbox: vi.fn() };
    const { rerender } = render(<ProductGallery {...props} images={many} active={0} />);
    expect(screen.queryByRole("button", { name: /Scroll thumbnails/ })).not.toBeInTheDocument();

    act(() => { width = 320; resize(); });
    expect(screen.getByRole("button", { name: "Scroll thumbnails right" })).toBeInTheDocument();
    act(() => { width = 800; resize(); });
    expect(screen.queryByRole("button", { name: /Scroll thumbnails/ })).not.toBeInTheDocument();

    rerender(<ProductGallery {...props} images={[media[0]]} active={0} />);
    expect(screen.queryByTestId("gallery-thumbs")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Scroll thumbnails/ })).not.toBeInTheDocument();
  });
});

describe("ProductGallery desktop stage navigation", () => {
  const many: ProductImage[] = Array.from({ length: 8 }, (_, index) => ({
    ...media[0],
    id: `photo-${index}`,
    url: `/image-${index}.jpg`,
    sortOrder: index,
  }));

  it("moves one media at a time from the controls drawn over the main photo", async () => {
    installDesktopViewport(true);
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const open = vi.fn();
    const props = { images: many, onSelect, onOpenLightbox: open };
    const { rerender } = render(<ProductGallery {...props} active={0} />);

    expect(screen.getByRole("button", { name: "Show previous media" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Show next media" }));
    expect(onSelect).toHaveBeenLastCalledWith(1);

    rerender(<ProductGallery {...props} active={4} />);
    await user.click(screen.getByRole("button", { name: "Show previous media" }));
    expect(onSelect).toHaveBeenLastCalledWith(3);

    rerender(<ProductGallery {...props} active={7} />);
    expect(screen.getByRole("button", { name: "Show next media" })).toBeDisabled();
    expect(open).not.toHaveBeenCalled();
  });

  it("leaves the phone carousel without stage controls", () => {
    installDesktopViewport(false);
    render(<ProductGallery images={many} active={0} onSelect={vi.fn()} onOpenLightbox={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Show previous media" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show next media" })).not.toBeInTheDocument();
  });

  it("omits the stage controls for a single media item", () => {
    installDesktopViewport(true);
    render(<ProductGallery images={[media[0]]} active={0} onSelect={vi.fn()} onOpenLightbox={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Show previous media" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show next media" })).not.toBeInTheDocument();
  });
});

describe("ProductGallery swipe", () => {
  it("reports the next image after the carousel settles", () => {
    vi.useFakeTimers();
    const onSelect = vi.fn();
    render(
      <ProductGallery
        images={media}
        active={0}
        onSelect={onSelect}
        onOpenLightbox={vi.fn()}
      />,
    );

    const track = screen.getByRole("group", { name: "Product media" });
    giveTrackSize(track);
    (track as HTMLDivElement).scrollLeft = 300;
    fireEvent.scroll(track);
    act(() => {
      vi.advanceTimersByTime(150);
    });

    expect(onSelect).toHaveBeenCalledWith(1);
  });

  it("keeps the current image when the finger barely moved", () => {
    vi.useFakeTimers();
    const onSelect = vi.fn();
    render(
      <ProductGallery
        images={media}
        active={0}
        onSelect={onSelect}
        onOpenLightbox={vi.fn()}
      />,
    );

    const track = screen.getByRole("group", { name: "Product media" });
    giveTrackSize(track);
    (track as HTMLDivElement).scrollLeft = 40;
    fireEvent.scroll(track);
    act(() => {
      vi.advanceTimersByTime(150);
    });

    expect(onSelect).not.toHaveBeenCalled();
  });

  it("does not open the lightbox with the click that ends a swipe", () => {
    const onOpenLightbox = vi.fn();
    render(
      <ProductGallery
        images={media}
        active={0}
        onSelect={vi.fn()}
        onOpenLightbox={onOpenLightbox}
      />,
    );

    const track = screen.getByRole("group", { name: "Product media" });
    giveTrackSize(track);
    const second = screen.getByRole("button", { name: "Open media 2" });
    fireEvent.pointerDown(track);
    (track as HTMLDivElement).scrollLeft = 300;
    fireEvent.click(second);
    expect(onOpenLightbox).not.toHaveBeenCalled();

    fireEvent.pointerDown(track);
    fireEvent.click(second);
    expect(onOpenLightbox).toHaveBeenCalledWith(1);
  });

  it("preloads the first gallery image and gives it high fetch priority", () => {
    // The optimizer only emits a srcset for /uploads sources, which is what
    // every catalog photo is; the shorter fixture keeps the assertions about
    // the rendition ladder honest.
    const uploads: ProductImage[] = [
      {
        id: "upload-1",
        url: "/uploads/catalog/2026/hero.png",
        type: "IMAGE",
        altText: "Hero image",
        sortOrder: 0,
      },
    ];
    render(
      <ProductGallery
        images={uploads}
        active={0}
        onSelect={vi.fn()}
        onOpenLightbox={vi.fn()}
      />,
    );

    // The gallery photo is the phone LCP element; without a preload it waits
    // behind the stylesheet and the JS chunks.
    const preload = document.querySelector('link[rel="preload"][as="image"]');
    expect(preload).not.toBeNull();
    expect(preload!.getAttribute("href")).toBe(
      optimizedUploadImage(uploads[0].url, 1280),
    );
    expect(preload!.getAttribute("imagesrcset")).toBe(
      optimizedUploadImageSrcSet(uploads[0].url, COLUMN_IMAGE_WIDTHS),
    );
    expect(preload!.getAttribute("imagesizes")).toBe(
      "(min-width: 1024px) 50vw, 100vw",
    );

    const hero = screen.getByAltText("Hero image");
    expect(hero).toHaveAttribute("fetchpriority", "high");
  });
});
