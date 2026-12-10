import { BadRequestException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import type { PresignUploadInput } from './dto/upload.dto.js';
import { CosStorage, isCompleteCos, type CosSettings } from './cos-storage.js';
import { buildR2PresignedPutUrl, type PresignResult, type R2Settings } from './r2-presign.js';
import { VideoTranscoderService } from './video-transcoder.service.js';
import {
  ProductMediaOptimizerService,
  type ProductMediaProfile,
} from './product-media-optimizer.service.js';

const EXTENSION_BY_TYPE: Record<string, 'jpg' | 'png' | 'webp' | 'gif' | 'mp4' | 'webm' | 'mov'> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  // Animated product media: the optimizer detects animated files and serves
  // them untouched, so GIFs keep their frames on the storefront.
  'image/gif': 'gif',
  // Gallery entries can be short product videos, not just photos.
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
};

/** 5 MB per image — catalog photos and review photos are far below this. */
export const UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
/** 100 MB per video — short product clips; still well under a small VPS's
 * memory when buffered, and guarded against abuse by the throttle. */
export const VIDEO_MAX_BYTES = 100 * 1024 * 1024;
/** Videos under this size re-encode to roughly the same bytes; skip the
 * process and keep uploads snappy. */
const VIDEO_TRANSCODE_MIN_BYTES = 1_500_000;

const VIDEO_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);

export type ProcessedImageType = 'image/png' | 'image/webp';
export type ProcessedUploadResult = {
  url: string;
  key: string;
  storage: 'LOCAL' | 'R2' | 'COS';
  durable: boolean;
};

export interface SaveMediaOptions {
  /** Product media goes through the PDP-specific image/GIF/video pipeline. */
  profile?: ProductMediaProfile;
}

export interface SavedMediaResult {
  url: string;
  key: string;
  mediaType: 'IMAGE' | 'VIDEO';
  originalBytes: number;
  bytes: number;
  optimized: boolean;
  width?: number;
  height?: number;
  durationSeconds?: number;
}

export function maxBytesFor(contentType: string): number {
  return VIDEO_TYPES.has(contentType) ? VIDEO_MAX_BYTES : UPLOAD_MAX_BYTES;
}

@Injectable()
export class UploadsService {
  private readonly logger = new Logger(UploadsService.name);
  private cosStorage: CosStorage | null | undefined;

  constructor(
    private readonly config: ConfigService,
    @Inject(VideoTranscoderService) private readonly transcoder?: VideoTranscoderService,
    @Inject(ProductMediaOptimizerService)
    private readonly productOptimizer?: ProductMediaOptimizerService,
  ) {}

  /** Built once per process; null keeps uploads on local disk. */
  private cos(): CosStorage | null {
    if (this.cosStorage !== undefined) return this.cosStorage;
    const settings = this.config.get<Partial<CosSettings> | null>('cos');
    this.cosStorage = isCompleteCos(settings) ? new CosStorage(settings) : null;
    return this.cosStorage;
  }

  private async putCos(
    cos: CosStorage,
    key: string,
    body: Buffer,
    contentType: string,
  ): Promise<void> {
    try {
      await cos.putObject(key, body, contentType);
    } catch (error) {
      throw new ServiceUnavailableException({
        code: 'UPLOAD_STORAGE_FAILED',
        message: `COS upload failed: ${(error as Error)?.message ?? 'unknown error'}`,
      });
    }
  }

  // fileName is accepted for API stability but deliberately not used in the
  // key: keys are year/uuid only, so no path traversal or odd bytes survive.
  presign(contentType: PresignUploadInput['contentType'], _fileName: string): PresignResult {
    const r2 = this.config.get<Partial<R2Settings> | null>('r2');
    if (
      !r2 ||
      !r2.accountId ||
      !r2.accessKeyId ||
      !r2.secretAccessKey ||
      !r2.bucket ||
      !r2.publicBaseUrl
    ) {
      // Boot is intentionally allowed without R2; only presigning is unavailable.
      throw new ServiceUnavailableException('图片直传未配置（R2），可直接粘贴图片 URL');
    }
    const year = new Date().getUTCFullYear();
    const key = `catalog/${year}/${randomUUID()}.${EXTENSION_BY_TYPE[contentType]}`;
    return buildR2PresignedPutUrl(r2 as R2Settings, key, contentType, 600);
  }

  async saveProcessed(
    buffer: Buffer,
    contentType: ProcessedImageType,
    namespace: 'brand',
  ): Promise<ProcessedUploadResult> {
    if (buffer.length === 0) {
      throw new BadRequestException('Empty processed upload body');
    }
    if (buffer.length > UPLOAD_MAX_BYTES) {
      throw new BadRequestException('Processed image exceeds the 5 MB limit');
    }

    const extension = contentType === 'image/png' ? 'png' : 'webp';
    const year = new Date().getUTCFullYear();
    const key = `${namespace}/${year}/${randomUUID()}.${extension}`;
    const cos = this.cos();
    if (cos) {
      await this.putCos(cos, key, buffer, contentType);
      // Relative URL on purpose: the backend's COS fallback serves
      // /uploads/<key>, and the image optimizer keeps producing WebP for it.
      return {
        url: `/uploads/${key}`,
        key,
        storage: 'COS',
        durable: true,
      };
    }
    const r2 = this.config.get<Partial<R2Settings> | null>('r2');

    if (isCompleteR2(r2)) {
      const signed = buildR2PresignedPutUrl(r2, key, contentType, 600);
      const response = await fetch(signed.uploadUrl, {
        method: 'PUT',
        headers: { 'content-type': contentType },
        body: new Uint8Array(buffer),
      });
      if (!response.ok) {
        throw new ServiceUnavailableException({
          code: 'UPLOAD_STORAGE_FAILED',
          message: `Brand asset storage returned HTTP ${response.status}`,
        });
      }
      return {
        url: signed.publicUrl,
        key,
        storage: 'R2',
        durable: true,
      };
    }

    const dir = this.config.get<string>('upload.dir') ?? join(process.cwd(), 'uploads');
    const abs = join(dir, key);
    await mkdir(join(dir, namespace, String(year)), { recursive: true });
    await writeFile(abs, buffer);
    return {
      url: `/uploads/${key}`,
      key,
      storage: 'LOCAL',
      durable: this.config.get<boolean>('upload.durable') ?? false,
    };
  }

  /**
   * Catalog media upload: COS when configured, otherwise the local volume the
   * backend serves at /uploads/*. Keys mirror the COS layout
   * (catalog/<year>/<uuid>.<ext>) so a later storage switch only changes the
   * base URL.
   */
  async saveMedia(
    buffer: Buffer,
    contentType: string,
    options: SaveMediaOptions = {},
  ): Promise<SavedMediaResult> {
    let ext = EXTENSION_BY_TYPE[contentType];
    if (!ext) {
      throw new BadRequestException(`Unsupported media type: ${contentType}`);
    }
    if (buffer.length === 0) {
      throw new BadRequestException('Empty upload body');
    }
    const maxBytes = maxBytesFor(contentType);
    if (buffer.length > maxBytes) {
      throw new BadRequestException(
        VIDEO_TYPES.has(contentType)
          ? '视频超过 100MB 限制'
          : 'Image exceeds the 5 MB limit',
      );
    }

    let payload = buffer;
    let payloadType = contentType;
    let mediaType: 'IMAGE' | 'VIDEO' = VIDEO_TYPES.has(contentType) ? 'VIDEO' : 'IMAGE';
    let width: number | undefined;
    let height: number | undefined;
    let durationSeconds: number | undefined;
    let optimized = false;

    if (options.profile && this.productOptimizer) {
      const outcome = await this.productOptimizer.optimize(
        buffer,
        contentType,
        options.profile,
      );
      if (
        outcome &&
        outcome.buffer.length > 0 &&
        outcome.buffer.length < buffer.length
      ) {
        payload = outcome.buffer;
        payloadType = outcome.contentType;
        mediaType = outcome.mediaType;
        width = outcome.width;
        height = outcome.height;
        durationSeconds = outcome.durationSeconds;
        optimized = true;
      }
    } else if (
      this.transcoder &&
      VIDEO_TYPES.has(contentType) &&
      contentType !== 'video/webm' &&
      buffer.length >= VIDEO_TRANSCODE_MIN_BYTES
    ) {
      // Product clips arrive as raw phone/API exports; a uniform faststart
      // H.264 re-encode keeps the buyer-side start time in seconds. Any
      // transcoder decline (missing ffmpeg, timeout, grown file) stores the
      // original bytes — the upload itself never fails.
      const outcome = await this.transcoder.transcode(buffer, contentType);
      if (outcome && outcome.buffer.length > 0 && outcome.buffer.length < buffer.length) {
        payload = outcome.buffer;
        payloadType = outcome.contentType;
        optimized = true;
      }
    }
    ext = EXTENSION_BY_TYPE[payloadType] ?? ext;

    // Homepage/category uploads skip the optimizer, but the admin still needs
    // the real pixel width to warn that a hero below 2000px will be enlarged
    // on Retina screens. Header-only metadata read; failure keeps it unknown.
    if (mediaType === 'IMAGE' && width === undefined) {
      try {
        const metadata = await sharp(payload).metadata();
        if (metadata.width && metadata.height) {
          width = metadata.width;
          height = metadata.height;
        }
      } catch {
        // Malformed image bytes still upload; the warning just stays silent.
      }
    }

    const year = new Date().getUTCFullYear();
    const key = `catalog/${year}/${randomUUID()}.${ext}`;
    const result: SavedMediaResult = {
      url: `/uploads/${key}`,
      key,
      mediaType,
      originalBytes: buffer.length,
      bytes: payload.length,
      optimized,
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(durationSeconds !== undefined ? { durationSeconds } : {}),
    };
    const cos = this.cos();
    if (cos) {
      await this.putCos(cos, key, payload, payloadType);
      // Product videos must also exist on the local volume: COS fallback does
      // not implement Range, and Safari needs 206 for reliable playback.
      if (options.profile && mediaType === 'VIDEO') {
        await this.writeLocalCopy(key, payload).catch((error: unknown) => {
          this.logger.warn(
            `local video copy failed for ${key}: ${(error as Error).message}`,
          );
        });
      }
      // Same relative URL contract as the local branch: see cos-fallback.ts.
      return result;
    }

    await this.writeLocalCopy(key, payload);
    return result;
  }

  private async writeLocalCopy(key: string, payload: Buffer): Promise<void> {
    const dir = this.config.get<string>('upload.dir') ?? join(process.cwd(), 'uploads');
    const abs = join(dir, key);
    await mkdir(join(dir, key.split('/').slice(0, -1).join('/')), {
      recursive: true,
    });
    await writeFile(abs, payload);
  }

  /** Byte size for a stored media URL, used by the admin media report. */
  async mediaSize(url: string): Promise<number | null> {
    const key = mediaKey(url);
    if (key) {
      const dir = this.config.get<string>('upload.dir') ?? join(process.cwd(), 'uploads');
      try {
        return (await stat(join(dir, key))).size;
      } catch {
        // COS-only assets are the norm after the storage migration.
      }
      const cos = this.cos();
      if (cos) {
        const size = await cos.headObject(key);
        if (size !== null) return size;
      }
    }
    // Remote media is left unmeasured: product uploads live under /uploads/,
    // and HEADing arbitrary operator-supplied URLs would be an SSRF vector.
    return null;
  }
}

function isCompleteR2(
  value: Partial<R2Settings> | null | undefined,
): value is R2Settings {
  return Boolean(
    value?.accountId &&
      value.accessKeyId &&
      value.secretAccessKey &&
      value.bucket &&
      value.publicBaseUrl,
  );
}

function mediaKey(url: string): string | null {
  if (!url.startsWith('/uploads/')) return null;
  const key = url.slice('/uploads/'.length).split('?')[0];
  return key && !key.includes('..') ? key : null;
}
