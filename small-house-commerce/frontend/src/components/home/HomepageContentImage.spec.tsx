import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { HomepageContentImage } from "./HomepageContentImage";
import { optimizedUploadImage } from "@/lib/image-url";

describe("HomepageContentImage", () => {
  it("replaces a failed image with an inert placeholder and retries a different source", () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const { container, rerender } = render(<HomepageContentImage src="/uploads/first.jpg" className="h-full w-full" />);
    const image = container.querySelector("img")!;
    expect(image).toHaveAttribute("alt", "");
    fireEvent.error(image);
    expect(container.querySelector("img")).toBeNull();
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
    expect(container.firstElementChild).toHaveClass("h-full", "w-full");
    rerender(<HomepageContentImage src="/uploads/second.jpg" />);
    expect(container.querySelector("img")).toHaveAttribute("src", optimizedUploadImage("/uploads/second.jpg", 1440));
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockRestore();
  });

  it("caps phone renditions at 1080 while keeping 1440 for desktop", () => {
    const { container } = render(
      <HomepageContentImage src="/uploads/catalog/2026/hero.png" sizes="(min-width: 1024px) 60vw, 100vw" />,
    );
    const source = container.querySelector("picture source");
    expect(source).not.toBeNull();
    expect(source).toHaveAttribute("media", "(max-width: 1023px)");
    expect(source!.getAttribute("srcset")).toContain("w=1080&q=75 1080w");
    expect(source!.getAttribute("srcset")).not.toContain("w=1440");
    expect(source).toHaveAttribute("sizes", "(min-width: 1024px) 60vw, 100vw");
    const img = container.querySelector("img")!;
    expect(img.getAttribute("srcset")).toContain("w=1440&q=75 1440w");
  });

  it("skips the picture wrapper for sources the optimizer does not handle", () => {
    const { container } = render(<HomepageContentImage src="https://cdn.example.com/hero.png" />);
    expect(container.querySelector("picture")).toBeNull();
    expect(container.querySelector("img")).toHaveAttribute("src", "https://cdn.example.com/hero.png");
  });
});
