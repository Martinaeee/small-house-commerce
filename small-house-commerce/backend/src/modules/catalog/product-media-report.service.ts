import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { UploadsService } from '../uploads/uploads.service.js';

const RUM_WINDOW_DAYS = 7;
const RUM_MAX_ROWS = 5_000;
const SIZE_LOOKUP_CONCURRENCY = 4;

const MB = 1024 * 1024;
const IMAGE_ATTENTION_BYTES = 1.5 * MB;
const VIDEO_ATTENTION_BYTES = 2 * MB;
const GIF_ATTENTION_BYTES = 1 * MB;
const TOTAL_ATTENTION_BYTES = 8 * MB;
const TOTAL_HEAVY_BYTES = 20 * MB;
const VIDEO_HEAVY_BYTES = 5 * MB;
const GIF_HEAVY_BYTES = 3 * MB;

export type MediaKind = 'IMAGE' | 'VIDEO' | 'GIF';
export type MediaGrade = 'A' | 'B' | 'C';
export type MediaGradeReasonCode = 'TOTAL' | 'VIDEO' | 'GIF' | 'IMAGE';

export interface MediaGradeReason {
  code: MediaGradeReasonCode;
  mb: number;
}

export interface ProductMediaAsset {
  url: string;
  kind: MediaKind;
  scope: 'gallery' | 'detail' | 'card';
  position: number;
  variantName?: string;
  slot?: 'cover' | 'hover';
  bytes: number | null;
  status: 'ok' | 'attention' | 'unknown';
}

export interface ProductMediaRumStats {
  samples: number;
  lcpMs: number | null;
  initialMediaBytes: number | null;
  mediaBytes: number | null;
  totalBytes: number | null;
}

export interface ProductMediaReport {
  productId: string;
  productName: string;
  productSlug: string;
  generatedAt: string;
  assets: ProductMediaAsset[];
  totals: {
    count: number;
    imageCount: number;
    videoCount: number;
    gifCount: number;
    sourceBytes: number;
    unknownCount: number;
    largestBytes: number | null;
  };
  grade: {
    value: MediaGrade;
    reasons: MediaGradeReason[];
  };
  rum: {
    windowDays: number;
    sampleCount: number;
    mobile: ProductMediaRumStats;
    desktop: ProductMediaRumStats;
    all: ProductMediaRumStats;
  };
}

type ProductWithMedia = {
  id: string;
  name: string;
  slug: string;
  images: Array<{
    url: string;
    type: string;
    sortOrder: number;
    optionValueId: string | null;
    variantId: string | null;
  }>;
  detailBlocks: Array<{
    url: string;
    type: string;
    sortOrder: number;
    optionValueId: string | null;
    variantId: string | null;
    groupKey: string | null;
  }>;
  variants: Array<{ name: string; cardMedia: Prisma.JsonValue | null }>;
};

type RumRow = {
  deviceType: string;
  metadata: Prisma.JsonValue | null;
};

@Injectable()
export class ProductMediaReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly uploads: UploadsService,
  ) {}

  async get(productId: string): Promise<ProductMediaReport | null> {
    const product = (await this.prisma.product.findUnique({
      where: { id: productId },
      select: {
        id: true,
        name: true,
        slug: true,
        images: {
          select: {
            url: true,
            type: true,
            sortOrder: true,
            optionValueId: true,
            variantId: true,
          },
          orderBy: { sortOrder: 'asc' },
        },
        detailBlocks: {
          select: {
            url: true,
            type: true,
            sortOrder: true,
            optionValueId: true,
            variantId: true,
            groupKey: true,
          },
          orderBy: { sortOrder: 'asc' },
        },
        variants: { select: { name: true, cardMedia: true } },
      },
    })) as ProductWithMedia | null;
    if (!product) return null;

    const assets = await this.collectAssets(product);
    const totals = this.totals(assets);
    const grade = this.grade(assets, totals.sourceBytes);
    const rum = await this.rum(product.id);

    return {
      productId: product.id,
      productName: product.name,
      productSlug: product.slug,
      generatedAt: new Date().toISOString(),
      assets,
      totals,
      grade,
      rum,
    };
  }

  private async collectAssets(product: ProductWithMedia): Promise<ProductMediaAsset[]> {
    const rows: Array<Omit<ProductMediaAsset, 'bytes' | 'status'>> = [];
    const seen = new Set<string>();
    const add = (
      url: string,
      kindHint: string,
      scope: ProductMediaAsset['scope'],
      position: number,
      extra: { variantName?: string; slot?: 'cover' | 'hover' } = {},
    ): void => {
      const trimmed = url.trim();
      if (!trimmed || seen.has(trimmed)) return;
      seen.add(trimmed);
      rows.push({ url: trimmed, kind: kindFor(trimmed, kindHint), scope, position, ...extra });
    };

    product.images.forEach((image, index) => {
      add(image.url, image.type, 'gallery', index + 1);
    });
    product.detailBlocks.forEach((block, index) => {
      add(block.url, block.type, 'detail', index + 1);
    });
    for (const variant of product.variants) {
      for (const media of cardMediaUrls(variant.cardMedia)) {
        add(media.url, media.type, 'card', media.slot === 'cover' ? 1 : 2, {
          variantName: variant.name,
          slot: media.slot,
        });
      }
    }

    const sizes = await mapLimit(rows, SIZE_LOOKUP_CONCURRENCY, (row) =>
      this.uploads.mediaSize(row.url),
    );
    return rows.map((row, index) => {
      const bytes = sizes[index];
      return {
        ...row,
        bytes,
        status: assetStatus(row.kind, bytes),
      };
    });
  }

  private totals(assets: ProductMediaAsset[]): ProductMediaReport['totals'] {
    let sourceBytes = 0;
    let unknownCount = 0;
    let largestBytes: number | null = null;
    for (const asset of assets) {
      if (asset.bytes === null) {
        unknownCount += 1;
        continue;
      }
      sourceBytes += asset.bytes;
      largestBytes = largestBytes === null ? asset.bytes : Math.max(largestBytes, asset.bytes);
    }
    return {
      count: assets.length,
      imageCount: assets.filter((asset) => asset.kind === 'IMAGE').length,
      videoCount: assets.filter((asset) => asset.kind === 'VIDEO').length,
      gifCount: assets.filter((asset) => asset.kind === 'GIF').length,
      sourceBytes,
      unknownCount,
      largestBytes,
    };
  }

  private grade(
    assets: ProductMediaAsset[],
    sourceBytes: number,
  ): ProductMediaReport['grade'] {
    const reasons: MediaGradeReason[] = [];
    const max = (kind: MediaKind): number =>
      assets.reduce(
        (value, asset) =>
          asset.kind === kind && asset.bytes !== null
            ? Math.max(value, asset.bytes)
            : value,
        0,
      );
    const maxVideo = max('VIDEO');
    const maxGif = max('GIF');
    const maxImage = max('IMAGE');

    if (sourceBytes >= TOTAL_HEAVY_BYTES) {
      reasons.push({ code: 'TOTAL', mb: mbValue(sourceBytes) });
    }
    if (maxVideo >= VIDEO_HEAVY_BYTES) {
      reasons.push({ code: 'VIDEO', mb: mbValue(maxVideo) });
    }
    if (maxGif >= GIF_HEAVY_BYTES) {
      reasons.push({ code: 'GIF', mb: mbValue(maxGif) });
    }
    if (reasons.length > 0) return { value: 'C', reasons };

    if (sourceBytes >= TOTAL_ATTENTION_BYTES) {
      reasons.push({ code: 'TOTAL', mb: mbValue(sourceBytes) });
    }
    if (maxVideo > VIDEO_ATTENTION_BYTES) {
      reasons.push({ code: 'VIDEO', mb: mbValue(maxVideo) });
    }
    if (maxGif > GIF_ATTENTION_BYTES) {
      reasons.push({ code: 'GIF', mb: mbValue(maxGif) });
    }
    if (maxImage > IMAGE_ATTENTION_BYTES) {
      reasons.push({ code: 'IMAGE', mb: mbValue(maxImage) });
    }
    return reasons.length > 0 ? { value: 'B', reasons } : { value: 'A', reasons };
  }

  private async rum(productId: string): Promise<ProductMediaReport['rum']> {
    const since = new Date(Date.now() - RUM_WINDOW_DAYS * 24 * 60 * 60 * 1000);
    const rows = (await this.prisma.analyticsEvent.findMany({
      where: {
        productId,
        eventName: 'PDP_MEDIA_PERFORMANCE',
        createdAt: { gte: since },
      },
      select: { deviceType: true, metadata: true },
      orderBy: { createdAt: 'desc' },
      take: RUM_MAX_ROWS,
    })) as RumRow[];

    const groups = {
      mobile: new StatsAccumulator(),
      desktop: new StatsAccumulator(),
      all: new StatsAccumulator(),
    };
    for (const row of rows) {
      const metadata = isRecord(row.metadata) ? row.metadata : null;
      if (!metadata) continue;
      const device = row.deviceType === 'mobile' ? 'mobile' : 'desktop';
      groups.all.add(metadata);
      groups[device].add(metadata);
    }

    return {
      windowDays: RUM_WINDOW_DAYS,
      sampleCount: groups.all.loadSamples,
      mobile: groups.mobile.finish(),
      desktop: groups.desktop.finish(),
      all: groups.all.finish(),
    };
  }
}

class StatsAccumulator {
  loadSamples = 0;
  private hiddenSamples = 0;
  private lcp: number[] = [];
  private initialMedia: number[] = [];
  private initialTotal: number[] = [];
  private hiddenMedia: number[] = [];
  private hiddenTotal: number[] = [];

  add(metadata: Record<string, unknown>): void {
    const stage = metadata.stage === 'hidden' ? 'hidden' : 'load';
    const lcp = numberIn(metadata.lcpMs, 120_000);
    const initialMedia = numberIn(metadata.initialMediaBytes, 200 * MB);
    const media = numberIn(metadata.mediaBytes, 200 * MB);
    const total = numberIn(metadata.totalBytes, 200 * MB);

    if (stage === 'load') {
      this.loadSamples += 1;
      push(this.lcp, lcp);
      push(this.initialMedia, initialMedia);
      push(this.initialTotal, total);
    } else {
      this.hiddenSamples += 1;
      push(this.hiddenMedia, media);
      push(this.hiddenTotal, total);
    }
  }

  finish(): ProductMediaRumStats {
    return {
      samples: this.loadSamples || this.hiddenSamples,
      lcpMs: median(this.lcp),
      initialMediaBytes: median(this.initialMedia),
      mediaBytes: median(this.hiddenMedia.length ? this.hiddenMedia : this.initialMedia),
      totalBytes: median(this.hiddenTotal.length ? this.hiddenTotal : this.initialTotal),
    };
  }
}

function kindFor(url: string, typeHint: string): MediaKind {
  const path = url.split('?')[0].toLowerCase();
  if (path.endsWith('.gif')) return 'GIF';
  if (path.endsWith('.mp4') || path.endsWith('.webm') || path.endsWith('.mov')) {
    return 'VIDEO';
  }
  return typeHint === 'VIDEO' ? 'VIDEO' : 'IMAGE';
}

function assetStatus(
  kind: MediaKind,
  bytes: number | null,
): ProductMediaAsset['status'] {
  if (bytes === null) return 'unknown';
  if (kind === 'GIF') return 'attention';
  if (kind === 'VIDEO') return bytes > VIDEO_ATTENTION_BYTES ? 'attention' : 'ok';
  return bytes > IMAGE_ATTENTION_BYTES ? 'attention' : 'ok';
}

function cardMediaUrls(
  value: Prisma.JsonValue | null,
): Array<{ url: string; type: string; slot: 'cover' | 'hover' }> {
  if (!isRecord(value)) return [];
  const out: Array<{ url: string; type: string; slot: 'cover' | 'hover' }> = [];
  for (const slot of ['cover', 'hover'] as const) {
    const media = value[slot];
    if (!isRecord(media) || typeof media.url !== 'string' || !media.url.trim()) {
      continue;
    }
    out.push({
      url: media.url,
      type: typeof media.type === 'string' ? media.type : 'IMAGE',
      slot,
    });
  }
  return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function numberIn(value: unknown, max: number): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max
    ? value
    : null;
}

function push(target: number[], value: number | null): void {
  if (value !== null) target.push(value);
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const value =
    sorted.length % 2 === 0
      ? (sorted[middle - 1]! + sorted[middle]!) / 2
      : sorted[middle]!;
  return Math.round(value);
}

function mbValue(bytes: number): number {
  return Math.round((bytes / MB) * 10) / 10;
}

async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index;
      index += 1;
      results[current] = await fn(items[current]!);
    }
  });
  await Promise.all(workers);
  return results;
}
