"use client";

import { useState, type ReactNode } from "react";
import type { Product } from "@/lib/api";
import {
  ProductDetailBody,
  ProductDetailMedia,
} from "./ProductDetailBody";
import { ProductInformation } from "./ProductInformation";
import mobileStyles from "./PdpMobile.module.css";
import { pdpHasVisibleHighlights } from "./pdp-details-visibility";
import { usePdpPurchase } from "./PdpPurchaseProvider";
import {
  groupDetailModules,
  partitionDetailBlocks,
  resolveDetailBlocksForSelection,
  type DetailBlockLike,
} from "./pdp-detail-blocks";

/** How many detail media the page shows before the shopper asks for more. */
const DETAIL_PREVIEW_LIMIT = 9;

/**
 * The long detail media fold. Every detail image is stitched directly to the
 * next one; on phones each frame runs edge to edge. The first
 * DETAIL_PREVIEW_LIMIT modules (featured included) show before the shopper
 * asks for more. Once expanded, a second "Show less" sits at the fold so the
 * rest can be collapsed without scrolling to the bottom.
 */
function FoldableDetailMedia({
  featured,
  blocks,
}: {
  featured: DetailBlockLike | null;
  blocks: readonly DetailBlockLike[];
}): ReactNode {
  const [expanded, setExpanded] = useState(false);
  const all = featured ? [featured, ...blocks] : [...blocks];
  if (all.length === 0) return null;

  // A carousel group is one module, so the fold counts modules not rows and
  // never splits a group across the preview boundary.
  const modules = groupDetailModules(all);
  const previewModules = modules.slice(0, DETAIL_PREVIEW_LIMIT);
  const moreModules = modules.slice(DETAIL_PREVIEW_LIMIT);
  const previewBlocks = previewModules.flatMap((module) =>
    module.kind === "single" ? [module.block] : module.blocks,
  );
  const moreBlocks = moreModules.flatMap((module) =>
    module.kind === "single" ? [module.block] : module.blocks,
  );
  const canToggle = moreModules.length > 0;
  const toggleClass =
    "mx-auto rounded-lg border border-border bg-card px-6 py-2.5 text-sm font-semibold text-cta transition hover:border-cta focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta";

  return (
    <div className="flex flex-col">
      <ProductDetailMedia blocks={previewBlocks} fullBleed />
      {canToggle && expanded ? (
        <button
          type="button"
          aria-expanded={true}
          onClick={() => setExpanded(false)}
          className={`${toggleClass} my-4`}
        >
          Show less
        </button>
      ) : null}
      {canToggle && expanded ? (
        <ProductDetailMedia blocks={moreBlocks} fullBleed />
      ) : null}
      {canToggle ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
          className={`${toggleClass} mt-4`}
        >
          {expanded ? "Show less" : `See more (${moreModules.length})`}
        </button>
      ) : null}
    </div>
  );
}

export function PdpDetails({
  product,
  detailsHtml,
}: {
  product: Product;
  /** Landing page rich text / custom HTML; replaces the live copy. */
  detailsHtml?: string;
}): ReactNode {
  const { product: purchaseProduct, primaryLine, primaryDerived } =
    usePdpPurchase();
  const scopedBlocks = resolveDetailBlocksForSelection(
    product.detailBlocks ?? [],
    purchaseProduct.options,
    primaryLine.selectedValueIds,
    primaryDerived.resolvedVariant?.id ?? null,
  );
  const { featured, remaining } = partitionDetailBlocks(scopedBlocks);
  const richHtml = detailsHtml?.trim() ?? "";
  const hasBody =
    Boolean(product.description?.trim()) || pdpHasVisibleHighlights(product);
  const mediaOnly =
    !hasBody &&
    !richHtml &&
    (featured !== null || remaining.length > 0);
  // With rich landing copy the wrapper owns the anchor: ProductDetailBody is
  // skipped so the landing snapshot is the only Details body.
  const detailsAnchor =
    richHtml || (!hasBody && (featured !== null || remaining.length > 0))
      ? "details"
      : undefined;

  return (
    <div className="flex flex-col gap-8">
      {/* With visible highlights the block and the detail deck are one unit:
          the bullets sit directly above the first image, no module gap. */}
      <div
        id={detailsAnchor}
        className={
          pdpHasVisibleHighlights(product)
            ? "flex scroll-mt-32 flex-col"
            : mediaOnly
              ? "flex scroll-mt-32 flex-col gap-2"
              : "flex scroll-mt-32 flex-col gap-8"
        }
      >
        {mediaOnly ? (
          <h2 className={`${mobileStyles.detailHeading} text-xs font-semibold text-ink-secondary lg:hidden`}>Product details</h2>
        ) : null}
        {richHtml ? (
          <section className="rounded-lg border border-border bg-card p-6">
            <h2 className="mb-3 text-2xl font-semibold text-ink">Description</h2>
            <div
              className="text-base leading-relaxed text-ink-secondary [&_p]:my-3 [&_h3]:my-4 [&_h3]:text-lg [&_h3]:font-semibold [&_h4]:my-3 [&_h4]:font-semibold [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-1 [&_a]:text-cta [&_a]:underline"
              dangerouslySetInnerHTML={{ __html: richHtml }}
            />
          </section>
        ) : (
          <ProductDetailBody
            description={product.description}
            features={product.features}
            highlightsVisible={product.highlightsVisible !== false}
          />
        )}
        <FoldableDetailMedia featured={featured} blocks={remaining} />
      </div>
      <ProductInformation product={product} />
    </div>
  );
}
