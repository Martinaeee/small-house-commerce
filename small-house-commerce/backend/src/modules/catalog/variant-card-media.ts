import { z } from 'zod';
import { siteMediaUrl } from '../../common/site-media-url.js';

export const variantCardImageSchema = z.object({
  type: z.literal('IMAGE'),
  url: siteMediaUrl(),
  altText: z.string().max(255).nullable(),
}).strict();

export const variantCardMediaSchema = z.object({
  cover: variantCardImageSchema.nullable(),
  hover: variantCardImageSchema.nullable(),
  thumbnail: variantCardImageSchema.nullable().optional(),
}).strict();

export type VariantCardImage = z.infer<typeof variantCardImageSchema>;
export type VariantCardMedia = z.infer<typeof variantCardMediaSchema>;

/**
 * Reads the optional per-combination thumbnail from stored card media without
 * leaking or trusting the rest of the JSON blob.
 */
export function readVariantThumbnail(cardMedia: unknown): VariantCardImage | null {
  if (cardMedia === null || typeof cardMedia !== 'object') return null;
  const parsed = variantCardImageSchema.safeParse(
    (cardMedia as { thumbnail?: unknown }).thumbnail,
  );
  return parsed.success ? parsed.data : null;
}
