import type { Product, ProductDetailBlock, ProductImage } from "./api";
import type { LandingBlock, LandingContent, LandingMedia } from "./marketing-content";

type HeroBlock = Extract<LandingBlock, { type: "hero" }>;
type GalleryBlock = Extract<LandingBlock, { type: "gallery" }>;
type DetailBlock = Extract<LandingBlock, { type: "detail" }>;
type TextBlock = Extract<LandingBlock, { type: "richText" | "custom" }>;

export interface LandingPdpPromo {
  headline: string;
  subtext: string | null;
}

export interface LandingPdpView {
  /** Live product with the landing page's presentation merged in. */
  product: Product;
  /** Undefined when the page has no gallery block, so the PDP falls back. */
  galleryMedia?: readonly LandingMedia[];
  /** Rich text / custom HTML rendered as the Details body. */
  detailsHtml: string;
  promo: LandingPdpPromo | null;
}

function toImages(media: readonly LandingMedia[]): ProductImage[] {
  return media.map((item, index) => ({
    id: `landing-gallery-${index}`,
    url: item.url,
    type: item.type,
    altText: item.altText,
    sortOrder: index,
  }));
}

function toDetailBlocks(media: readonly LandingMedia[]): ProductDetailBlock[] {
  return media.map((item, index) => ({
    id: `landing-detail-${index}`,
    url: item.url,
    type: item.type,
    altText: item.altText,
    ...(item.heading ? { heading: item.heading } : {}),
    ...(item.intro ? { intro: item.intro } : {}),
    sortOrder: index,
    optionValueId: item.optionValueId,
    variantId: item.variantId,
    groupKey: item.groupKey ?? null,
  }));
}

/**
 * Projects saved landing content onto the shared PDP layout: the hero supplies
 * the H1/tagline, the gallery and detail deck replace the product media, and
 * rich text becomes the Details body. Transactional fields (SKUs, price,
 * stock, reviews, specs) stay live from the product.
 */
export function buildLandingPdpView(
  product: Product,
  content: LandingContent,
): LandingPdpView {
  const hero = content.blocks.find(
    (block): block is HeroBlock => block.type === "hero",
  );
  const gallery = content.blocks.find(
    (block): block is GalleryBlock => block.type === "gallery",
  );
  const detail = content.blocks.find(
    (block): block is DetailBlock => block.type === "detail",
  );
  const detailsHtml = content.blocks
    .filter(
      (block): block is TextBlock =>
        block.type === "richText" || block.type === "custom",
    )
    .map((block) => block.props.html)
    .join("");

  // An empty gallery block must not blank the PDP stage; absent/empty falls
  // back to the product's own media. Detail media is strict: an empty landing
  // deck means the page shows no detail images.
  const galleryMedia =
    gallery && gallery.props.media.length > 0
      ? gallery.props.media
      : undefined;
  const sharedGallery = (galleryMedia ?? []).filter(
    (item) => !item.optionValueId && !item.variantId,
  );
  const headline = hero?.props.promoHeadline?.trim() ?? "";

  return {
    product: {
      ...product,
      name: hero?.props.title?.trim() || product.name,
      tagline: hero ? hero.props.tagline?.trim() || null : product.tagline,
      images: galleryMedia ? toImages(sharedGallery) : product.images,
      detailBlocks: detail ? toDetailBlocks(detail.props.media) : [],
      description: null,
      features: null,
    },
    galleryMedia,
    detailsHtml,
    promo: headline
      ? { headline, subtext: hero?.props.promoSubtext?.trim() || null }
      : null,
  };
}
