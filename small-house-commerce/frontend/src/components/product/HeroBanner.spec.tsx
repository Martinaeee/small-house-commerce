import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { HeroStyle } from "@/lib/api";
import { HeroBanner } from "./HeroBanner";

function heroStyle(overrides: Partial<HeroStyle> = {}): HeroStyle {
  return {
    titleOverride: null,
    titleColor: null,
    titleSize: null,
    titleFont: null,
    backgroundType: "SOLID",
    backgroundColor: null,
    backgroundImageUrl: null,
    backgroundBlur: 0,
    ...overrides,
  };
}

describe("HeroBanner", () => {
  it("keeps the carded look for admin previews", () => {
    const { container } = render(<HeroBanner name="Office" />);

    const section = container.querySelector("section")!;
    expect(section.className).toContain("rounded-lg");
    expect(section.className).not.toContain("w-full");
    expect(section.getAttribute("style")).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "Office" })).toBeInTheDocument();
  });

  it("renders full-bleed with a brand panel and overlaid breadcrumb", () => {
    const { container } = render(
      <HeroBanner
        name="Office"
        fullBleed
        breadcrumb={
          <nav aria-label="Breadcrumb">
            <span>Home</span> › Office
          </nav>
        }
      />,
    );

    const section = container.querySelector("section")!;
    expect(section.className).toContain("w-full");
    expect(section.className).not.toContain("rounded-lg");
    expect(section.className).not.toContain("bg-card");
    expect(section.style.backgroundImage).toContain("linear-gradient");
    expect(screen.getByRole("heading", { level: 1, name: "Office" })).toHaveStyle({
      color: "#ffffff",
    });
    expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toBeInTheDocument();
  });

  it("uses a lighter text-safe overlay over a full-bleed photo", () => {
    const { container } = render(
      <HeroBanner
        name="Office"
        fullBleed
        style={heroStyle({
          backgroundType: "IMAGE",
          backgroundImageUrl: "/uploads/office-hero.jpg",
          backgroundBlur: 8,
        })}
      />,
    );

    const section = container.querySelector("section")!;
    const layers = section.querySelectorAll<HTMLElement>("[aria-hidden]");
    expect(layers[0].style.backgroundImage).toContain("/uploads/office-hero.jpg");
    expect(layers[0].style.filter).toBe("blur(8px)");
    expect(layers[1].className).toContain("from-ink/45");
    expect(screen.getByRole("heading", { level: 1, name: "Office" })).toHaveStyle({
      color: "#ffffff",
    });
  });

  it("prefers the admin title override and explicit colour", () => {
    render(
      <HeroBanner
        name="Office"
        fullBleed
        style={heroStyle({ titleOverride: "Desks & Tables", titleColor: "#123456" })}
      />,
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "Desks & Tables" }),
    ).toHaveStyle({ color: "#123456" });
  });
});
