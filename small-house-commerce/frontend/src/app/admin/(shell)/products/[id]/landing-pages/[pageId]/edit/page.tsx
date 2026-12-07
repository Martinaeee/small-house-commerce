import type { Metadata } from "next";
import { LandingPageEditor } from "@/components/admin/landing/LandingPageEditor";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function EditLandingPagePage({
  params,
}: {
  params: Promise<{ id: string; pageId: string }>;
}) {
  const { id, pageId } = await params;
  return <LandingPageEditor productId={id} pageId={pageId} />;
}
