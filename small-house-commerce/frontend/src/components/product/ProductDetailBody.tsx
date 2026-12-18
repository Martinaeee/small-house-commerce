import { Fragment, type ReactNode } from "react";
import { visibleFeatureLines } from "@/lib/feature-lines";
import { groupDetailModules, type DetailBlockLike } from "./pdp-detail-blocks";
import { DetailCarousel } from "./DetailCarousel";
import { ViewportVideo } from "./ViewportVideo";
import { optimizedUploadImage, optimizedUploadImageSrcSet, COLUMN_IMAGE_WIDTHS } from "@/lib/image-url";
import mobileStyles from "./PdpMobile.module.css";

export type { DetailBlockLike } from "./pdp-detail-blocks";

function DetailModuleFrame({ children }: { children: ReactNode }): ReactNode {
  return (
    <div
      data-testid="detail-media-card"
      className="lg:overflow-hidden lg:rounded-2xl lg:bg-card"
    >
      {children}
    </div>
  );
}

/**
 * A module's heading/intro lives on its first row in the admin, but any row
 * of the module may carry it after a reorder — the first non-empty copy wins.
 */
function moduleCopy(blocks: readonly DetailBlockLike[]): {
  heading: string | null;
  intro: string | null;
} {
  return {
    heading: blocks.map((block) => block.heading?.trim() ?? "").find(Boolean) || null,
    intro: blocks.map((block) => block.intro?.trim() ?? "").find(Boolean) || null,
  };
}

function DetailModuleIntro({
  heading,
  intro,
}: {
  heading: string | null;
  intro: string | null;
}): ReactNode {
  if (!heading && !intro) return null;
  return (
    <div
      data-testid="detail-module-intro"
      className="px-5 pb-6 pt-7 text-center sm:px-10 sm:pb-8 sm:pt-10 lg:pb-9 lg:pt-12"
    >
      {heading ? (
        <h3 className="text-xl font-semibold leading-tight tracking-[-0.02em] text-ink sm:text-[26px] lg:text-[28px]">
          {heading}
        </h3>
      ) : null}
      {intro ? (
        <p
          className={`mx-auto max-w-[600px] whitespace-pre-line text-sm leading-relaxed text-ink-secondary sm:text-[15px] sm:leading-7${
            heading ? " mt-2.5 sm:mt-3" : ""
          }`}
        >
          {intro}
        </p>
      ) : null}
    </div>
  );
}

function DetailMedia({
  block,
  index,
  fullBleed,
}: {
  block: DetailBlockLike;
  index: number;
  fullBleed: boolean;
}): ReactNode {
  const frame = fullBleed
    ? "-mx-4 w-[calc(100%+2rem)] max-w-none sm:mx-0 sm:w-full"
    : "w-full";
  if (block.type === "VIDEO") {
    return (
      <ViewportVideo
        src={block.url}
        // Short product loops: silent, looping and chromeless, like the
        // animated images they replace.
        mode="TEASER"
        ariaLabel={block.altText ?? "Product detail video"}
        className={`${frame} bg-black`}
      />
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={optimizedUploadImage(block.url, 1280)}
      srcSet={optimizedUploadImageSrcSet(block.url, COLUMN_IMAGE_WIDTHS)}
      sizes="(min-width: 1024px) 880px, 100vw"
      alt={block.altText ?? ""}
      loading="lazy"
      className={`${frame} block`}
      data-detail-index={index}
    />
  );
}

export function ProductDetailMedia({
  blocks,
  fullBleed = false,
}: {
  blocks: readonly DetailBlockLike[];
  /** Phones: run each image edge to edge. The images themselves are stitched. */
  fullBleed?: boolean;
}): ReactNode {
  if (blocks.length === 0) return null;

  return (
    <div className="mx-auto flex w-full flex-col lg:max-w-[880px] lg:gap-2.5">
      {groupDetailModules(blocks).map((module, index) => {
        const key =
          module.kind === "single"
            ? `${module.block.url}-${module.block.type}-${index}`
            : module.groupKey;
        const copy = moduleCopy(
          module.kind === "single" ? [module.block] : module.blocks,
        );
        const hasCopy = Boolean(copy.heading || copy.intro);
        // Copy-led modules read as one editorial block: centered heading and
        // intro sit directly on top of the media. Phones run the whole block
        // edge to edge so its width matches the page; larger screens keep the
        // media in the catalog column rather than double-breaking out of it.
        const mediaFullBleed = hasCopy ? false : fullBleed;
        const media = module.kind === "single" ? (
          <DetailMedia
            block={module.block}
            index={index}
            fullBleed={mediaFullBleed}
          />
        ) : (
          <DetailCarousel
            blocks={module.blocks}
            fullBleed={mediaFullBleed}
            index={index}
          />
        );
        if (hasCopy) {
          return (
            <section
              key={key}
              data-testid="detail-module"
              className={`${
                fullBleed
                  ? "-mx-4 my-1.5 w-[calc(100%+2rem)] max-w-none sm:mx-0 sm:w-full sm:rounded-2xl sm:border sm:border-border/60 lg:my-0"
                  : "my-1.5 w-full rounded-2xl border border-border/60 lg:my-0"
              } overflow-hidden bg-card`}
            >
              <DetailModuleIntro heading={copy.heading} intro={copy.intro} />
              <div data-testid="detail-media-card" className="w-full">
                {media}
              </div>
            </section>
          );
        }
        return (
          <Fragment key={key}>
            <DetailModuleFrame>{media}</DetailModuleFrame>
          </Fragment>
        );
      })}
    </div>
  );
}

export function ProductDetailBody({
  description,
  features,
  highlightsVisible = true,
  featured = null,
  blocks,
}: {
  description?: string | null;
  features?: string | null;
  /** Whole-block switch authored in the admin form; off hides every bullet. */
  highlightsVisible?: boolean;
  featured?: DetailBlockLike | null;
  /** Compatibility input for the existing Admin live preview. */
  blocks?: readonly DetailBlockLike[];
}): ReactNode {
  const intro = description?.trim() ?? "";
  const highlights = highlightsVisible ? visibleFeatureLines(features) : [];
  const leadMedia = blocks
    ? blocks.filter((block) => block.url.trim() !== "")
    : featured
      ? [featured]
      : [];

  if (!intro && highlights.length === 0 && leadMedia.length === 0) return null;

  return (
    <section id="details" className="flex scroll-mt-32 flex-col gap-4">
      {/* JD-style small section label above the detail deck (phones only). */}
      <h2 className={`${mobileStyles.detailHeading} text-xs font-semibold text-ink-secondary lg:hidden`}>Product details</h2>
      {intro ? (
        <div className="rounded-lg border border-border bg-card p-6">
          <h2 className="mb-3 text-2xl font-semibold text-ink">Description</h2>
          <p className="whitespace-pre-line text-base leading-relaxed text-ink-secondary">
            {intro}
          </p>
        </div>
      ) : null}

      <div className="flex flex-col">
        {highlights.length > 0 ? (
          <div className="pb-6">
            <h2 className="mb-3 text-2xl font-semibold text-ink">
              Why You’ll Love It
            </h2>
            <ul className="grid gap-2 sm:grid-cols-2">
              {highlights.map((highlight, index) => (
                <li
                  key={`${highlight}-${index}`}
                  className="flex items-start gap-2 text-base leading-relaxed text-ink-secondary"
                >
                  <span aria-hidden className="mt-0.5 font-semibold text-cta">
                    ✓
                  </span>
                  {highlight}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <ProductDetailMedia blocks={leadMedia} />
      </div>
    </section>
  );
}
