import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import sharp, { type Metadata } from 'sharp';
import { VideoTranscoderService } from './video-transcoder.service.js';

const execFileAsync = promisify(execFile);

export type ProductMediaProfile = 'product' | 'product-image';

export interface OptimizedProductMedia {
  buffer: Buffer;
  contentType: string;
  mediaType: 'IMAGE' | 'VIDEO';
  width?: number;
  height?: number;
  durationSeconds?: number;
}

/** PDP images are served at 1280/1440; keeping 2000px preserves retina detail. */
const MAX_IMAGE_EDGE = 2000;
const IMAGE_OPTIMIZE_MIN_BYTES = 1_000_000;
const IMAGE_WEBP_QUALITY = 82;
const MAX_INPUT_PIXELS = 80_000_000;
const GIF_MAX_EDGE = 960;
const GIF_MAX_FPS = 15;
const GIF_CRF = 26;
const VIDEO_TRANSCODE_MIN_BYTES = 1_500_000;

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const VIDEO_TYPES = new Set(['video/mp4', 'video/quicktime']);

@Injectable()
export class ProductMediaOptimizerService {
  private readonly logger = new Logger(ProductMediaOptimizerService.name);
  private ffmpegActive = 0;

  constructor(
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(VideoTranscoderService) private readonly transcoder: VideoTranscoderService,
  ) {}

  /**
   * Best-effort product media optimization. Returns null whenever keeping the
   * uploaded bytes is safer: unsupported input, a failed encoder, or an output
   * that is not smaller than the source.
   */
  async optimize(
    buffer: Buffer,
    contentType: string,
    profile: ProductMediaProfile,
  ): Promise<OptimizedProductMedia | null> {
    try {
      if (contentType === 'image/gif') {
        // Card thumbnails are image-only in the admin form; converting there
        // would hand the card an unusable VIDEO type.
        if (profile === 'product-image') return null;
        return (await this.isAnimatedGif(buffer))
          ? await this.gifToVideo(buffer)
          : await this.optimizeImage(buffer, contentType);
      }
      if (IMAGE_TYPES.has(contentType)) {
        return await this.optimizeImage(buffer, contentType);
      }
      if (VIDEO_TYPES.has(contentType) && buffer.length >= VIDEO_TRANSCODE_MIN_BYTES) {
        const outcome = await this.transcoder.transcode(buffer, contentType, {
          product: true,
        });
        return outcome
          ? {
              buffer: outcome.buffer,
              contentType: outcome.contentType,
              mediaType: 'VIDEO',
            }
          : null;
      }
      return null;
    } catch (error) {
      this.logger.warn(
        `product media optimization skipped (${(error as Error).name})`,
      );
      return null;
    }
  }

  private async isAnimatedGif(buffer: Buffer): Promise<boolean> {
    const metadata = await sharp(buffer, {
      failOn: 'error',
      limitInputPixels: MAX_INPUT_PIXELS,
    }).metadata();
    return (metadata.pages ?? 1) > 1;
  }

  private async optimizeImage(
    buffer: Buffer,
    contentType: string,
  ): Promise<OptimizedProductMedia | null> {
    if (!IMAGE_TYPES.has(contentType)) return null;
    const decoded = sharp(buffer, {
      failOn: 'error',
      limitInputPixels: MAX_INPUT_PIXELS,
    }).rotate();
    const source = await decoded.metadata();
    const width = source.autoOrient?.width ?? source.width ?? 0;
    const height = source.autoOrient?.height ?? source.height ?? 0;
    const oversized =
      width > MAX_IMAGE_EDGE ||
      height > MAX_IMAGE_EDGE ||
      buffer.length >= IMAGE_OPTIMIZE_MIN_BYTES;

    if (!oversized && contentType !== 'image/gif') return null;

    const output = await decoded
      .clone()
      .resize({
        width: MAX_IMAGE_EDGE,
        height: MAX_IMAGE_EDGE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: IMAGE_WEBP_QUALITY, effort: 4 })
      .toBuffer();

    if (output.length >= buffer.length) return null;
    const metadata = await sharp(output).metadata();
    if (!metadata.width || !metadata.height) return null;

    return {
      buffer: output,
      contentType: 'image/webp',
      mediaType: 'IMAGE',
      width: metadata.width,
      height: metadata.height,
    };
  }

  private async gifToVideo(buffer: Buffer): Promise<OptimizedProductMedia | null> {
    if (this.ffmpegActive >= 1) {
      this.logger.warn('GIF encoder busy; keeping original upload');
      return null;
    }
    this.ffmpegActive += 1;
    let workDir: string | undefined;
    try {
      const source = await sharp(buffer, {
        failOn: 'error',
        limitInputPixels: MAX_INPUT_PIXELS,
      }).metadata();
      workDir = await mkdtemp(join(tmpdir(), 'luwag-gif-video-'));
      const input = join(workDir, 'in.gif');
      const output = join(workDir, 'out.mp4');
      await writeFile(input, buffer);
      await execFileAsync(
        this.config.get<string>('upload.ffmpegPath') || 'ffmpeg',
        [
          '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
          '-threads', '1', '-filter_threads', '1',
          '-i', input,
          '-vf', `fps=${GIF_MAX_FPS},scale='min(${GIF_MAX_EDGE},iw)':-2:flags=lanczos`,
          '-c:v', 'libx264', '-threads', '1', '-preset', 'veryfast',
          '-crf', String(GIF_CRF), '-pix_fmt', 'yuv420p', '-an',
          '-movflags', '+faststart', '-f', 'mp4', output,
        ],
        {
          timeout: Number(this.config.get<number>('upload.videoTranscodeTimeoutMs')) || 60_000,
          killSignal: 'SIGKILL',
          maxBuffer: 256 * 1024,
        },
      );
      const encoded = await readFile(output);
      if (encoded.length === 0 || encoded.length >= buffer.length) return null;
      const width = source.autoOrient?.width ?? source.width ?? 0;
      const height = source.autoOrient?.height ?? source.height ?? 0;
      const scale = width > GIF_MAX_EDGE ? GIF_MAX_EDGE / width : 1;
      const durationSeconds =
        typeof source.delay === 'number' && source.delay > 0
          ? ((source.pages ?? 1) * source.delay) / 1000
          : undefined;
      return {
        buffer: encoded,
        contentType: 'video/mp4',
        mediaType: 'VIDEO',
        width: width > 0 ? Math.round(width * scale) : undefined,
        height: height > 0 ? Math.round((height * scale) / 2) * 2 : undefined,
        durationSeconds,
      };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? 'ENCODING_FAILED';
      this.logger.warn(`GIF optimization failed (${code}); keeping original upload`);
      return null;
    } finally {
      if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
      this.ffmpegActive -= 1;
    }
  }
}
