import type { Metadata } from "next";
import { LandingPageEditor } from "@/components/admin/landing/LandingPageEditor";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function NewLandingPagePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <LandingPageEditor productId={id} />;
}
