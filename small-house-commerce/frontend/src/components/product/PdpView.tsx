import { Suspense, type ReactNode } from "react";
import { PdpClient } from "./PdpClient";
import { PdpPurchaseProvider } from "./PdpPurchaseProvider";
import { PdpDetails } from "./PdpDetails";
import { pdpHasDetails } from "./pdp-details-visibility";
import { PdpSectionNavGate } from "./PdpSectionNavGate";
import { PdpQuickCodOrderSlot } from "./PdpQuickCodOrderSlot";
import { PdpRecommendations } from "./PdpRecommendations";
import { PdpQuickRecommendations } from "./PdpQuickRecommendations";
import { ProductFeedback } from "./ProductFeedback";
import { PdpPerformanceReporter } from "./PdpPerformanceReporter";
import { RecentlyViewed } from "@/components/home/RecentlyViewed";
import { TrustBar } from "@/components/ui/TrustBar";
import mobileStyles from "./PdpMobile.module.css";
import { fetchSiteSettings } from "@/lib/site-settings";
import type { DeliveryWindows } from "@/lib/deliveryWindow";
import type { Product } from "@/lib/api";
import type { LandingMedia } from "@/lib/marketing-content";
import type { CategoryCrumb } from "@/lib/pdp-products";

/**
 * Shared PDP body for both /products/[slug] and /lp/[slug]. The LP route
 * supplies a merged product (overridden name/images), its landing gallery,
 * details HTML and optional promoSlot; everything else (reviews, specs, price,
 * related) is the shared product.
 */
export async function PdpView({
  product,
  category,
  delivery,
  related,
  jsonLd,
  promoSlot,
  productPath,
  initialVariantId,
  landingGallery,
  detailsHtml,
}: {
  product: Product;
  /** Full root→leaf breadcrumb chain, auto-generated from the category tree. */
  category: CategoryCrumb[] | null;
  delivery: DeliveryWindows;
  related: Product[];
  jsonLd: unknown;
  promoSlot?: ReactNode;
  productPath?: string;
  initialVariantId?: string | null;
  /** Landing page gallery; scoped by the PDP's variant selection. */
  landingGallery?: readonly LandingMedia[];
  /** Landing rich text / custom HTML rendered as the Details body. */
  detailsHtml?: string;
}): Promise<ReactNode> {
  // Request-deduped with the layout's identical fetch (same URL + ISR tag).
  const settings = await fetchSiteSettings();
  // The anchor only earns its place when the section has something to show —
  // hidden feature bullets, the switched-off module and an empty landing body
  // do not count.
  const hasDetails =
    pdpHasDetails(product) || Boolean(detailsHtml?.trim());
  return (
    <div className="mx-auto max-w-[1200px] px-4 pb-8 pt-0 sm:px-6 lg:pt-8">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          // Escape "<" as the JSON escape so admin-authored strings cannot
          // break out of the script tag; JSON parsers still read it as "<".
          __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
        }}
      />
      <Suspense fallback={null}>
        <PdpPerformanceReporter productId={product.id} />
        <PdpPurchaseProvider
          product={product}
          initialVariantId={initialVariantId}
        >
          <PdpClient
            product={product}
            category={category}
            delivery={delivery}
            productPath={productPath}
            promoSlot={promoSlot}
            landingGallery={landingGallery}
            hideSellingPoints={settings.hideSellingPoints}
          />

          <PdpSectionNavGate product={product} hasDetails={hasDetails} />

          <section className="mt-6 flex flex-col gap-8">
            <PdpDetails product={product} detailsHtml={detailsHtml} />
            <PdpQuickCodOrderSlot />
            <ProductFeedback
              product={product}
              supportEmail={settings.supportEmail}
              supportHours={settings.supportHours}
            />
            <div className={mobileStyles.servicesBelowReviews}>
              <TrustBar />
            </div>
          </section>

          {/* Phone-only quick-add strip lives after the reviews block now. */}
          <PdpQuickRecommendations currentProduct={product} fallback={related} />
        </PdpPurchaseProvider>
      </Suspense>

      {related.length > 0 && (
        <PdpRecommendations currentProduct={product} fallback={related} />
      )}

      <RecentlyViewed excludeProductId={product.id} limit={4} />
    </div>
  );
}
