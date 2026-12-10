import { ServiceUnavailableException } from '@nestjs/common';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import type { R2Settings } from './r2-presign.js';
import { UploadsService } from './uploads.service.js';

const cosMock = vi.hoisted(() => ({
  putObject: vi.fn(
    (_options: unknown, callback: (error: unknown, data: unknown) => void) =>
      callback(null, { statusCode: 200 }),
  ),
}));
vi.mock('cos-nodejs-sdk-v5', () => ({
  default: class {
    putObject = cosMock.putObject;
  },
}));

const cosSettings = {
  secretId: 'AKIDEXAMPLE',
  secretKey: 'secretexample',
  bucket: 'luwagshop-1257828062',
  region: 'ap-singapore',
  publicBaseUrl: 'https://luwagshop-1257828062.cos.ap-singapore.myqcloud.com',
};

const settings: R2Settings = {
  accountId: 'acct123',
  accessKeyId: 'AKIAEXAMPLE',
  secretAccessKey: 'secretexample',
  bucket: 'smallhouse-catalog',
  publicBaseUrl: 'https://img.example.test',
};

afterEach(() => {
  vi.unstubAllGlobals();
  cosMock.putObject.mockClear();
});

describe('UploadsService.saveProcessed', () => {
  it('writes a server-named local derivative under the requested namespace', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'luwag-brand-upload-'));
    try {
      const config = {
        get: vi.fn((key: string) => {
          if (key === 'r2') return null;
          if (key === 'upload.dir') return dir;
          if (key === 'upload.durable') return false;
          return undefined;
        }),
      };
      const service = new UploadsService(config as never);
      const body = Buffer.from('processed-webp');

      const result = await service.saveProcessed(body, 'image/webp', 'brand');

      expect(result).toMatchObject({
        url: expect.stringMatching(/^\/uploads\/brand\/\d{4}\/[0-9a-f-]{36}\.webp$/),
        key: expect.stringMatching(/^brand\/\d{4}\/[0-9a-f-]{36}\.webp$/),
        storage: 'LOCAL',
        durable: false,
      });
      await expect(readFile(join(dir, result.key))).resolves.toEqual(body);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('uploads a Uint8Array through a signed R2 PUT and returns its public URL', async () => {
    const fetchMock = vi.fn(async (
      _url: string | URL | Request,
      _init?: RequestInit,
    ) => ({ ok: true, status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const config = {
      get: vi.fn((key: string) => {
        if (key === 'r2') return settings;
        if (key === 'upload.durable') return false;
        return undefined;
      }),
    };
    const service = new UploadsService(config as never);
    const body = Buffer.from('processed-png');

    const result = await service.saveProcessed(body, 'image/png', 'brand');

    expect(result).toMatchObject({
      url: expect.stringMatching(/^https:\/\/img\.example\.test\/brand\/\d{4}\/[0-9a-f-]{36}\.png$/),
      key: expect.stringMatching(/^brand\/\d{4}\/[0-9a-f-]{36}\.png$/),
      storage: 'R2',
      durable: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toContain('X-Amz-Signature=');
    expect(init).toMatchObject({
      method: 'PUT',
      headers: { 'content-type': 'image/png' },
    });
    expect(init!.body).toBeInstanceOf(Uint8Array);
    expect(Buffer.isBuffer(init!.body)).toBe(false);
    expect(Buffer.from(init!.body as Uint8Array)).toEqual(body);
  });

  it('fails when the signed R2 PUT is not successful', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503 })));
    const config = {
      get: vi.fn((key: string) => {
        if (key === 'r2') return settings;
        if (key === 'upload.durable') return false;
        return undefined;
      }),
    };
    const service = new UploadsService(config as never);

    await expect(
      service.saveProcessed(Buffer.from('x'), 'image/webp', 'brand'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});

describe('UploadsService.presign', () => {
  it('503s when R2 is not configured (boot still succeeds without env)', () => {
    const undefinedConfig = { get: vi.fn(() => undefined) };
    const partialConfig = { get: vi.fn(() => ({ ...settings, bucket: null })) };
    expect(() =>
      new UploadsService(undefinedConfig as never).presign('image/jpeg', 'a.jpg'),
    ).toThrow(ServiceUnavailableException);
    expect(() =>
      new UploadsService(partialConfig as never).presign('image/jpeg', 'a.jpg'),
    ).toThrow(ServiceUnavailableException);
  });

  it('mints a year/uuid key with the mapped extension and 10-minute expiry', () => {
    const config = { get: vi.fn((key: string) => (key === 'r2' ? settings : undefined)) };
    const service = new UploadsService(config as never);
    const jpg = service.presign('image/jpeg', 'photo.JPG');
    expect(jpg.key).toMatch(/^catalog\/2026\/[0-9a-f-]{36}\.jpg$/);
    expect(jpg.expiresIn).toBe(600);
    expect(jpg.publicUrl).toBe(`https://img.example.test/${jpg.key}`);
    expect(new URL(jpg.uploadUrl).searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);

    expect(service.presign('image/png', 'p.png').key).toMatch(/\.png$/);
    expect(service.presign('image/webp', 'p.webp').key).toMatch(/\.webp$/);
  });
});

describe('UploadsService COS storage', () => {
  const config = {
    get: vi.fn((key: string) =>
      key === 'cos' ? cosSettings : key === 'upload.durable' ? false : undefined,
    ),
  };

  it('uploads a catalog image to COS and keeps a relative /uploads URL', async () => {
    const service = new UploadsService(config as never);
    const res = await service.saveMedia(Buffer.from('png'), 'image/png');
    expect(res.url).toMatch(/^\/uploads\/catalog\/\d{4}\/[0-9a-f-]{36}\.png$/);
    expect(res.key).toMatch(/^catalog\/\d{4}\/[0-9a-f-]{36}\.png$/);
    expect(cosMock.putObject).toHaveBeenCalledWith(
      expect.objectContaining({
        Bucket: 'luwagshop-1257828062',
        Region: 'ap-singapore',
        Key: res.key,
        ContentType: 'image/png',
      }),
      expect.any(Function),
    );
  });

  it('uploads a processed brand asset to COS as durable storage', async () => {
    const service = new UploadsService(config as never);
    const res = await service.saveProcessed(Buffer.from('webp'), 'image/webp', 'brand');
    expect(res).toMatchObject({ storage: 'COS', durable: true });
    expect(res.url).toMatch(/^\/uploads\/brand\/\d{4}\/[0-9a-f-]{36}\.webp$/);
  });
});

describe('UploadsService.saveMedia', () => {
  const config = { get: vi.fn(() => null) };
  const service = new UploadsService(config as never);

  it('writes the buffer under catalog/<year>/<uuid>.<ext> and returns its /uploads URL', async () => {
    const res = await service.saveMedia(Buffer.from('fake-jpeg'), 'image/jpeg');
    expect(res.url).toMatch(/^\/uploads\/catalog\/\d{4}\/[0-9a-f-]{36}\.jpg$/);
    expect(res.key).toMatch(/^catalog\/\d{4}\/[0-9a-f-]{36}\.jpg$/);
  });

  it('reports the source pixel size for images that skip the optimizer', async () => {
    const png = await sharp({
      create: {
        width: 1200,
        height: 800,
        channels: 3,
        background: { r: 10, g: 20, b: 30 },
      },
    })
      .png()
      .toBuffer();
    const res = await service.saveMedia(png, 'image/png');
    expect(res.width).toBe(1200);
    expect(res.height).toBe(800);
  });

  it('maps png and webp extensions', async () => {
    expect((await service.saveMedia(Buffer.from('x'), 'image/png')).url.endsWith('.png')).toBe(true);
    expect((await service.saveMedia(Buffer.from('x'), 'image/webp')).url.endsWith('.webp')).toBe(true);
  });

  it('stores animated GIFs byte-for-byte under a .gif key', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'luwag-gif-upload-'));
    try {
      const localService = new UploadsService({
        get: vi.fn((key: string) => (key === 'upload.dir' ? dir : null)),
      } as never);
      // GIF89a header + trailer: enough for the storage path to keep it intact.
      const bytes = Buffer.from('474946383961010001000000002c00000000010001000002024401003b', 'hex');
      const res = await localService.saveMedia(bytes, 'image/gif');
      expect(res.url).toMatch(/\.gif$/);
      expect(res.key).toMatch(/^catalog\/\d{4}\/[0-9a-f-]{36}\.gif$/);
      expect(await readFile(join(dir, res.key))).toEqual(bytes);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('rejects unsupported types and empty bodies', async () => {
    await expect(service.saveMedia(Buffer.from('x'), 'image/bmp')).rejects.toThrow(/Unsupported media type/);
    await expect(service.saveMedia(Buffer.alloc(0), 'image/jpeg')).rejects.toThrow(/Empty upload/);
  });

  it('stores the transcoded bytes for a large mp4 and keeps the .mp4 key', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'luwag-video-upload-'));
    try {
      const transcoded = Buffer.from('tiny-faststart-mp4');
      const transcoder = { transcode: vi.fn(async () => ({ buffer: transcoded, contentType: 'video/mp4' })) };
      const localService = new UploadsService(
        { get: vi.fn((key: string) => (key === 'upload.dir' ? dir : null)) } as never,
        transcoder as never,
      );
      const big = Buffer.alloc(1_600_000, 0x5a); // above the 1.5 MB transcode gate

      const result = await localService.saveMedia(big, 'video/mp4');

      expect(transcoder.transcode).toHaveBeenCalledWith(big, 'video/mp4');
      expect(result.url).toMatch(/\.mp4$/);
      await expect(readFile(join(dir, result.key))).resolves.toEqual(transcoded);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 15000);

  it('keeps the original bytes when the transcoder declines or grows the file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'luwag-video-upload-'));
    try {
      const original = Buffer.alloc(1_600_000, 0x3c);
      const transcoder = { transcode: vi.fn(async () => null) };
      const localService = new UploadsService(
        { get: vi.fn((key: string) => (key === 'upload.dir' ? dir : null)) } as never,
        transcoder as never,
      );

      const result = await localService.saveMedia(original, 'video/mp4');
      expect((await readFile(join(dir, result.key))).equals(original)).toBe(true);

      const grower = { transcode: vi.fn(async () => ({ buffer: Buffer.alloc(2_000_000), contentType: 'video/mp4' })) };
      const growing = new UploadsService(
        { get: vi.fn((key: string) => (key === 'upload.dir' ? dir : null)) } as never,
        grower as never,
      );
      const result2 = await growing.saveMedia(original, 'video/mp4');
      expect(result2.url).toMatch(/\.mp4$/);
      const stored = await readFile(join(dir, result2.key));
      expect(stored.equals(original)).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('uses an mp4 key when a MOV upload is successfully converted', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'luwag-video-mov-'));
    try {
      const encoded = Buffer.from('smaller-mp4');
      const service = new UploadsService(
        { get: (key: string) => key === 'upload.dir' ? dir : null } as never,
        { transcode: async () => ({ buffer: encoded, contentType: 'video/mp4' }) } as never,
      );
      const result = await service.saveMedia(Buffer.alloc(1_600_000), 'video/quicktime');
      expect(result.key).toMatch(/\.mp4$/);
      expect((await readFile(join(dir, result.key))).equals(encoded)).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('never offers small videos or images to the transcoder', async () => {
    const transcoder = { transcode: vi.fn(async () => null) };
    const probing = new UploadsService(
      { get: vi.fn(() => null) } as never,
      transcoder as never,
    );
    await probing.saveMedia(Buffer.alloc(1_000, 0x21), 'video/mp4');
    await probing.saveMedia(Buffer.alloc(1_600_000, 0x21), 'image/jpeg');
    await probing.saveMedia(Buffer.alloc(1_600_000, 0x21), 'video/webm');
    expect(transcoder.transcode).not.toHaveBeenCalled();
  });
});

describe('UploadsService product media profiles', () => {
  it('stores the optimizer output and reports the new type for a GIF converted to video', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'luwag-product-profile-'));
    try {
      const encoded = Buffer.from('product-mp4');
      const optimizer = {
        optimize: vi.fn(async () => ({
          buffer: encoded,
          contentType: 'video/mp4',
          mediaType: 'VIDEO' as const,
          width: 480,
          height: 270,
          durationSeconds: 2,
        })),
      };
      const service = new UploadsService(
        { get: vi.fn((key: string) => (key === 'upload.dir' ? dir : null)) } as never,
        undefined,
        optimizer as never,
      );
      const input = Buffer.alloc(1_000, 0x47);

      const result = await service.saveMedia(input, 'image/gif', { profile: 'product' });

      expect(optimizer.optimize).toHaveBeenCalledWith(input, 'image/gif', 'product');
      expect(result).toMatchObject({
        mediaType: 'VIDEO',
        optimized: true,
        originalBytes: input.length,
        bytes: encoded.length,
        width: 480,
        height: 270,
        durationSeconds: 2,
      });
      expect(result.url).toMatch(/\.mp4$/);
      await expect(readFile(join(dir, result.key))).resolves.toEqual(encoded);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('falls back to the original bytes when the optimizer declines', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'luwag-product-fallback-'));
    try {
      const optimizer = { optimize: vi.fn(async () => null) };
      const legacy = { transcode: vi.fn(async () => null) };
      const service = new UploadsService(
        { get: vi.fn((key: string) => (key === 'upload.dir' ? dir : null)) } as never,
        legacy as never,
        optimizer as never,
      );
      const input = Buffer.alloc(1_600_000, 0x31);

      const result = await service.saveMedia(input, 'video/mp4', { profile: 'product' });

      expect(optimizer.optimize).toHaveBeenCalled();
      expect(legacy.transcode).not.toHaveBeenCalled();
      expect(result.optimized).toBe(false);
      expect(result.mediaType).toBe('VIDEO');
      expect(result.url).toMatch(/\.mp4$/);
      await expect(readFile(join(dir, result.key))).resolves.toEqual(input);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 15000);

  it('looks up the stored bytes of a local media URL for the report', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'luwag-media-size-'));
    try {
      await mkdir(join(dir, 'catalog', '2026'), { recursive: true });
      await writeFile(join(dir, 'catalog', '2026', 'thumb.webp'), Buffer.alloc(1_234, 0x61));
      const service = new UploadsService(
        { get: vi.fn((key: string) => (key === 'upload.dir' ? dir : null)) } as never,
      );

      await expect(
        service.mediaSize('/uploads/catalog/2026/thumb.webp'),
      ).resolves.toBe(1_234);
      await expect(
        service.mediaSize('/uploads/catalog/2026/missing.webp'),
      ).resolves.toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('never fetches an operator-supplied remote URL for the report', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const service = new UploadsService({ get: vi.fn(() => null) } as never);

    await expect(
      service.mediaSize('https://example.test/private.webp'),
    ).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
