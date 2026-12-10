"use client";

import type { ReactNode } from "react";
import type { Product } from "@/lib/api";
import type { LandingContent } from "@/lib/marketing-content";
import { buildLandingPdpView } from "@/lib/landing-pdp";
import { deliveryWindows } from "@/lib/deliveryWindow";
import { CartPreviewProvider } from "@/components/cart/CartContext";
import { useSiteSettings } from "@/components/site/SiteSettingsProvider";
import { PdpClient } from "@/components/product/PdpClient";
import { PdpDetails } from "@/components/product/PdpDetails";
import { PdpPurchaseProvider } from "@/components/product/PdpPurchaseProvider";
import { PdpSectionNavGate } from "@/components/product/PdpSectionNavGate";
import { pdpHasDetails } from "@/components/product/pdp-details-visibility";
import { ProductFeedback } from "@/components/product/ProductFeedback";
import { TrustBar } from "@/components/ui/TrustBar";

/**
 * Admin preview of a product landing page in the shared PDP layout, so the
 * editor shows the same stage, purchase panel and tabs as /lp/[slug].
 */
export function LandingPdpPreview({
  product,
  content,
}: {
  product: Product;
  content: LandingContent;
}): ReactNode {
  const settings = useSiteSettings();
  const view = buildLandingPdpView(product, content);
  const merged = view.product;
  const hasDetails =
    pdpHasDetails(merged) || Boolean(view.detailsHtml.trim());
  const promoSlot = view.promo ? (
    <div className="rounded-lg bg-sale px-4 py-3 text-white">
      <p className="text-base font-bold">{view.promo.headline}</p>
      {view.promo.subtext ? (
        <p className="mt-0.5 text-sm opacity-90">{view.promo.subtext}</p>
      ) : null}
    </div>
  ) : null;

  return (
    <div className="mx-auto max-w-[1200px] px-4 pb-24 pt-0 sm:px-6 md:pb-8 lg:pt-8">
      <CartPreviewProvider>
        <PdpPurchaseProvider product={merged}>
          <PdpClient
            product={merged}
            category={null}
            delivery={deliveryWindows()}
            productPath="/lp/preview"
            promoSlot={promoSlot}
            landingGallery={view.galleryMedia}
            preview
            hideSellingPoints={settings.hideSellingPoints}
          />
          <PdpSectionNavGate product={merged} hasDetails={hasDetails} />
          <section className="mt-6 flex flex-col gap-8">
            <PdpDetails product={merged} detailsHtml={view.detailsHtml} />
            <div inert={true}>
              <ProductFeedback
                product={merged}
                supportEmail={settings.supportEmail}
                supportHours={settings.supportHours}
              />
            </div>
            <TrustBar />
          </section>
        </PdpPurchaseProvider>
      </CartPreviewProvider>
    </div>
  );
}
