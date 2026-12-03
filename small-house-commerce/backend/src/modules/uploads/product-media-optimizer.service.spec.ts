import { describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { ProductMediaOptimizerService } from './product-media-optimizer.service.js';

function serviceWith(transcoder: { transcode: ReturnType<typeof vi.fn> }) {
  return new ProductMediaOptimizerService(
    { get: vi.fn(() => undefined) } as never,
    transcoder as never,
  );
}

describe('ProductMediaOptimizerService', () => {
  it('downscales an oversized product image to webp', async () => {
    const input = await sharp({
      create: { width: 2400, height: 1200, channels: 3, background: { r: 180, g: 90, b: 40 } },
    })
      .png()
      .toBuffer();
    const service = serviceWith({ transcode: vi.fn() });

    const result = await service.optimize(input, 'image/png', 'product');

    expect(result).not.toBeNull();
    expect(result).toMatchObject({
      contentType: 'image/webp',
      mediaType: 'IMAGE',
      width: 2000,
      height: 1000,
    });
    expect(result!.buffer.length).toBeLessThan(input.length);
  }, 20000);

  it('leaves a small image alone', async () => {
    const input = await sharp({
      create: { width: 100, height: 100, channels: 3, background: { r: 20, g: 40, b: 60 } },
    })
      .png()
      .toBuffer();
    const service = serviceWith({ transcode: vi.fn() });

    await expect(service.optimize(input, 'image/png', 'product')).resolves.toBeNull();
  });

  it('keeps GIFs unchanged for card media', async () => {
    const gif = Buffer.from(
      '474946383961010001000000002c00000000010001000002024401003b',
      'hex',
    );
    const transcoder = { transcode: vi.fn() };
    const service = serviceWith(transcoder);

    await expect(service.optimize(gif, 'image/gif', 'product-image')).resolves.toBeNull();
    expect(transcoder.transcode).not.toHaveBeenCalled();
  });

  it('returns null instead of failing on a broken image', async () => {
    const service = serviceWith({ transcode: vi.fn() });

    await expect(
      service.optimize(Buffer.from('not-an-image'), 'image/jpeg', 'product'),
    ).resolves.toBeNull();
  });

  it('sends large product videos to the product transcoder profile', async () => {
    const encoded = Buffer.from('encoded-product-video');
    const transcoder = {
      transcode: vi.fn(async () => ({ buffer: encoded, contentType: 'video/mp4' })),
    };
    const service = serviceWith(transcoder);
    const input = Buffer.alloc(1_600_000, 0x5a);

    const result = await service.optimize(input, 'video/mp4', 'product');

    expect(transcoder.transcode).toHaveBeenCalledWith(input, 'video/mp4', {
      product: true,
    });
    expect(result).toMatchObject({ buffer: encoded, mediaType: 'VIDEO' });
  }, 15000);

  it('does not transcode a small video', async () => {
    const transcoder = { transcode: vi.fn() };
    const service = serviceWith(transcoder);

    await expect(
      service.optimize(Buffer.alloc(1_000, 0x21), 'video/mp4', 'product'),
    ).resolves.toBeNull();
    expect(transcoder.transcode).not.toHaveBeenCalled();
  });
});
