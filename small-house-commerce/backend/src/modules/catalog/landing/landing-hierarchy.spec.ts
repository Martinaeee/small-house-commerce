import { describe, expect, it } from 'vitest';
import type { LandingContent } from './landing-content.js';
import { mergeLandingModules } from './landing-hierarchy.js';

const media = (url: string) => ({ url, type: 'IMAGE' as const, altText: null, optionValueId: null, variantId: null });

function content(overrides: Partial<LandingContent> = {}): LandingContent {
  return {
    schemaVersion: 1,
    seoTitle: 'Child SEO',
    seoDescription: 'Child description',
    startAt: null,
    endAt: null,
    blocks: [
      { id: 'hero', type: 'hero', sourceKey: 'hero:p1', props: { title: 'Child title', tagline: 'Child tagline', promoHeadline: 'Child promo', promoSubtext: null } },
      { id: 'gallery', type: 'gallery', sourceKey: 'gallery:p1', props: { media: [media('child-gallery.jpg')] } },
      { id: 'buy', type: 'buy', sourceKey: 'buy:p1', props: {} },
      { id: 'detail', type: 'detail', sourceKey: 'detail:p1', props: { media: [media('child-detail.jpg')] } },
      { id: 'copy', type: 'richText', sourceKey: null, props: { html: '<p>Child copy</p>' } },
      { id: 'facts', type: 'facts', sourceKey: 'facts:p1', props: {} },
    ],
    ...overrides,
  };
}

const mother: LandingContent = {
  schemaVersion: 1,
  seoTitle: 'Mother SEO',
  seoDescription: 'Mother description',
  startAt: null,
  endAt: null,
  blocks: [
    { id: 'mother-hero', type: 'hero', sourceKey: 'hero:p1', props: { title: 'Mother title', tagline: 'Mother tagline', promoHeadline: 'Mother promo', promoSubtext: 'Mother subtext' } },
    { id: 'mother-gallery', type: 'gallery', sourceKey: 'gallery:p1', props: { media: [media('mother-gallery.jpg')] } },
    { id: 'mother-buy', type: 'buy', sourceKey: 'buy:p1', props: {} },
    { id: 'mother-copy', type: 'richText', sourceKey: null, props: { html: '<p>Mother copy</p>' } },
    { id: 'mother-custom', type: 'custom', sourceKey: null, props: { html: '<div>Mother custom</div>' } },
    { id: 'mother-facts', type: 'facts', sourceKey: 'facts:p1', props: {} },
  ],
};

describe('mergeLandingModules', () => {
  it('copies only selected modules and leaves every other child override intact', () => {
    const result = mergeLandingModules(content(), mother, ['gallery']);
    expect(result.blocks.find((block) => block.type === 'gallery')).toMatchObject({ id: 'gallery', props: { media: [media('mother-gallery.jpg')] } });
    expect(result.blocks.find((block) => block.type === 'hero')).toMatchObject({ props: { title: 'Child title', promoHeadline: 'Child promo' } });
    expect(result.blocks.find((block) => block.type === 'detail')).toMatchObject({ props: { media: [media('child-detail.jpg')] } });
    expect(result.seoTitle).toBe('Child SEO');
  });

  it('syncs the hero title/tagline without erasing the child promo override', () => {
    const result = mergeLandingModules(content(), mother, ['hero']);
    expect(result.blocks.find((block) => block.type === 'hero')).toMatchObject({ id: 'hero', props: { title: 'Mother title', tagline: 'Mother tagline', promoHeadline: 'Child promo' } });
  });

  it('syncs promo separately from the hero title', () => {
    const result = mergeLandingModules(content(), mother, ['promo']);
    expect(result.blocks.find((block) => block.type === 'hero')).toMatchObject({ props: { title: 'Child title', promoHeadline: 'Mother promo', promoSubtext: 'Mother subtext' } });
  });

  it('replaces rich text/custom blocks while preserving the other child blocks and ids', () => {
    const result = mergeLandingModules(content(), mother, ['content']);
    expect(result.blocks.map((block) => block.id)).toEqual(['hero', 'gallery', 'buy', 'detail', 'copy', 'mother-custom', 'facts']);
    expect(result.blocks.find((block) => block.id === 'copy')).toMatchObject({ type: 'richText', props: { html: '<p>Mother copy</p>' } });
    expect(result.blocks.find((block) => block.id === 'mother-custom')).toMatchObject({ type: 'custom' });
    expect(result.blocks.find((block) => block.type === 'detail')).toMatchObject({ props: { media: [media('child-detail.jpg')] } });
  });

  it('removes a child detail block when the selected detail module no longer exists on the mother', () => {
    const withoutDetail = { ...mother, blocks: mother.blocks.filter((block) => block.type !== 'detail') };
    const result = mergeLandingModules(content(), withoutDetail, ['detail']);
    expect(result.blocks.some((block) => block.type === 'detail')).toBe(false);
  });

  it('syncs SEO fields only when selected', () => {
    expect(mergeLandingModules(content(), mother, ['seo'])).toMatchObject({ seoTitle: 'Mother SEO', seoDescription: 'Mother description' });
    expect(mergeLandingModules(content(), mother, ['hero']).seoTitle).toBe('Child SEO');
  });
});
