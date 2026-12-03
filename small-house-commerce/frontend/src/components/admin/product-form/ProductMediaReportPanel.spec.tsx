import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { adminApi, type AdminProductMediaReport } from "@/lib/admin-api";
import { AdminI18nProvider, setAdminLang } from "@/lib/admin-i18n";
import { ProductMediaReportPanel } from "./ProductMediaReportPanel";

const MB = 1024 * 1024;

const report: AdminProductMediaReport = {
  productId: "product-1",
  productName: "Adaptive Chair",
  productSlug: "adaptive-chair",
  generatedAt: "2026-12-03T00:00:00.000Z",
  assets: [
    { url: "/uploads/a.webp", kind: "IMAGE", scope: "gallery", position: 1, bytes: Math.round(0.5 * MB), status: "ok" },
    { url: "/uploads/b.mp4", kind: "VIDEO", scope: "gallery", position: 2, bytes: Math.round(2.5 * MB), status: "attention" },
    { url: "/uploads/c.gif", kind: "GIF", scope: "detail", position: 1, bytes: Math.round(1.2 * MB), status: "attention" },
    { url: "/uploads/card.webp", kind: "IMAGE", scope: "card", position: 1, variantName: "Red", slot: "cover", bytes: Math.round(0.3 * MB), status: "ok" },
    { url: "/uploads/card-2.webp", kind: "IMAGE", scope: "card", position: 2, variantName: "Red", slot: "hover", bytes: Math.round(0.3 * MB), status: "ok" },
  ],
  totals: {
    count: 5,
    imageCount: 3,
    videoCount: 1,
    gifCount: 1,
    sourceBytes: Math.round(4.8 * MB),
    unknownCount: 0,
    largestBytes: Math.round(2.5 * MB),
  },
  grade: { value: "B", reasons: [{ code: "VIDEO", mb: 2.5 }, { code: "GIF", mb: 1.2 }] },
  rum: {
    windowDays: 7,
    sampleCount: 2,
    mobile: { samples: 1, lcpMs: 2000, initialMediaBytes: MB, mediaBytes: 5 * MB, totalBytes: 6 * MB },
    desktop: { samples: 1, lcpMs: 1000, initialMediaBytes: Math.round(0.5 * MB), mediaBytes: 4 * MB, totalBytes: 5 * MB },
    all: { samples: 2, lcpMs: 1500, initialMediaBytes: Math.round(0.75 * MB), mediaBytes: Math.round(4.5 * MB), totalBytes: Math.round(5.5 * MB) },
  },
};

beforeEach(() => setAdminLang("en"));
afterEach(() => vi.restoreAllMocks());

it("shows the source weight, grade and real-load medians", async () => {
  vi.spyOn(adminApi, "getProductMediaReport").mockResolvedValue(report);
  render(<AdminI18nProvider><ProductMediaReportPanel productId="product-1" /></AdminI18nProvider>);

  await waitFor(() => expect(screen.getByText("Page weight: Heavy (B)")).toBeInTheDocument());
  expect(screen.getByText("Total source weight")).toBeInTheDocument();
  expect(screen.getByText("4.80 MB")).toBeInTheDocument();
  expect(screen.getByText("5 files · 3 images / 1 videos / 1 GIFs")).toBeInTheDocument();
  expect(screen.getByText("A video is 2.5 MB")).toBeInTheDocument();
  expect(screen.getByText("2.00 s")).toBeInTheDocument();
  expect(screen.getAllByText("5.00 MB").length).toBeGreaterThan(0);
  expect(screen.getByText("Needs your action (2)")).toBeInTheDocument();
  expect(screen.getAllByText("Gallery image 2").length).toBeGreaterThan(0);
  expect(screen.getAllByText("Detail block 1").length).toBeGreaterThan(0);
  expect(screen.getByText("Re-upload this video: it will be compressed and muted.")).toBeInTheDocument();
  expect(screen.getByText("Re-upload this GIF: it will be converted to a muted looping video.")).toBeInTheDocument();
  expect(screen.getByText("All media (5)")).toBeInTheDocument();
  expect(screen.getAllByText("Review")).toHaveLength(2);
});

it("confirms when nothing needs to be re-uploaded", async () => {
  vi.spyOn(adminApi, "getProductMediaReport").mockResolvedValue({
    ...report,
    assets: report.assets.map((asset) => ({ ...asset, status: "ok" })),
    grade: { value: "A", reasons: [] },
  });
  render(<AdminI18nProvider><ProductMediaReportPanel productId="product-1" /></AdminI18nProvider>);

  await waitFor(() => expect(screen.getByText("Page weight: OK (A)")).toBeInTheDocument());
  expect(screen.getByText("Page weight is OK; no media needs re-uploading.")).toBeInTheDocument();
  expect(screen.queryByText(/Needs your action/)).not.toBeInTheDocument();
});

it("falls back to the largest files when only the page total is heavy", async () => {
  vi.spyOn(adminApi, "getProductMediaReport").mockResolvedValue({
    ...report,
    assets: report.assets.map((asset) => ({ ...asset, status: "ok" })),
    grade: { value: "B", reasons: [{ code: "TOTAL", mb: 9.2 }] },
  });
  render(<AdminI18nProvider><ProductMediaReportPanel productId="product-1" /></AdminI18nProvider>);

  await waitFor(() => expect(screen.getByText("Needs your action (3)")).toBeInTheDocument());
  expect(screen.getByText("The page total is heavy. Start with these largest files:")).toBeInTheDocument();
  expect(screen.getAllByText("Gallery image 2").length).toBeGreaterThan(0);
});

it("explains when there are no real-visit samples yet", async () => {
  vi.spyOn(adminApi, "getProductMediaReport").mockResolvedValue({
    ...report,
    rum: {
      windowDays: 7,
      sampleCount: 0,
      mobile: { samples: 0, lcpMs: null, initialMediaBytes: null, mediaBytes: null, totalBytes: null },
      desktop: { samples: 0, lcpMs: null, initialMediaBytes: null, mediaBytes: null, totalBytes: null },
      all: { samples: 0, lcpMs: null, initialMediaBytes: null, mediaBytes: null, totalBytes: null },
    },
  });
  render(<AdminI18nProvider><ProductMediaReportPanel productId="product-1" /></AdminI18nProvider>);

  await waitFor(() => expect(screen.getByText(/No real-visit samples yet/)).toBeInTheDocument());
  expect(screen.getByText("0 samples in the last 7 days")).toBeInTheDocument();
});

it("renders nothing before the product has been saved", () => {
  const fetchReport = vi.spyOn(adminApi, "getProductMediaReport");
  const view = render(<AdminI18nProvider><ProductMediaReportPanel productId={null} /></AdminI18nProvider>);

  expect(view.container).toBeEmptyDOMElement();
  expect(fetchReport).not.toHaveBeenCalled();
});
