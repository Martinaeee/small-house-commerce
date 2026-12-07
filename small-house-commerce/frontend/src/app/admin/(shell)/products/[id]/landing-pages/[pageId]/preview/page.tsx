import type { Metadata } from "next";
import MarketingPreview from "@/components/admin/marketing/MarketingPreview";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function LandingPagePreviewPage({
  params,
}: {
  params: Promise<{ id: string; pageId: string }>;
}) {
  const { id, pageId } = await params;
  return <MarketingPreview pageId={pageId} productId={id} />;
}
