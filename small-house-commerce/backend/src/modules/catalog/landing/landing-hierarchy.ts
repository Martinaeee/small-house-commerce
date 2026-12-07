import { randomUUID } from 'node:crypto';
import type { LandingBlock, LandingContent } from './landing-content.js';

export const LANDING_SYNC_MODULES = ['hero', 'promo', 'gallery', 'detail', 'content', 'seo'] as const;
export type LandingSyncModule = (typeof LANDING_SYNC_MODULES)[number];

type BlockType = LandingBlock['type'];
type BlockOf<T extends BlockType> = Extract<LandingBlock, { type: T }>;

const CONTENT_TYPES = new Set<BlockType>(['richText', 'custom']);

function blockOf<T extends BlockType>(content: LandingContent, type: T): BlockOf<T> | undefined {
  return content.blocks.find((block) => block.type === type) as BlockOf<T> | undefined;
}

function uniqueId(preferred: string, blocks: readonly LandingBlock[], reserved: ReadonlySet<string>): string {
  if (!blocks.some((block) => block.id === preferred) && !reserved.has(preferred)) return preferred;
  let id = randomUUID();
  while (blocks.some((block) => block.id === id) || reserved.has(id)) id = randomUUID();
  return id;
}

function insertIndexFor(content: LandingContent, type: BlockType): number {
  if (type === 'hero') return 0;
  if (type === 'gallery') {
    const hero = content.blocks.findIndex((block) => block.type === 'hero');
    return hero >= 0 ? hero + 1 : 0;
  }
  const tail = content.blocks.findIndex((block) => ['facts', 'reviews', 'faq'].includes(block.type));
  return tail >= 0 ? tail : content.blocks.length;
}

function syncStructuralBlock(content: LandingContent, mother: LandingContent, type: 'gallery' | 'detail'): LandingContent {
  const incoming = blockOf(mother, type);
  const existing = content.blocks.findIndex((block) => block.type === type);
  if (!incoming) {
    return { ...content, blocks: content.blocks.filter((block) => block.type !== type) };
  }
  const blocks = structuredClone(content.blocks);
  if (existing >= 0) {
    blocks[existing] = { ...structuredClone(incoming), id: blocks[existing]!.id };
    return { ...content, blocks };
  }
  const id = uniqueId(incoming.id, blocks, new Set());
  blocks.splice(insertIndexFor(content, type), 0, { ...structuredClone(incoming), id });
  return { ...content, blocks };
}

function syncHero(content: LandingContent, mother: LandingContent): LandingContent {
  const incoming = blockOf(mother, 'hero');
  const existing = content.blocks.findIndex((block) => block.type === 'hero');
  if (!incoming) {
    return { ...content, blocks: content.blocks.filter((block) => block.type !== 'hero') };
  }
  const blocks = structuredClone(content.blocks);
  if (existing >= 0) {
    const current = blocks[existing] as BlockOf<'hero'>;
    blocks[existing] = {
      ...current,
      props: { ...current.props, title: incoming.props.title, tagline: incoming.props.tagline },
    };
    return { ...content, blocks };
  }
  const id = uniqueId(incoming.id, blocks, new Set());
  blocks.splice(0, 0, { ...structuredClone(incoming), id });
  return { ...content, blocks };
}

function syncPromo(content: LandingContent, mother: LandingContent): LandingContent {
  const incoming = blockOf(mother, 'hero');
  const existing = content.blocks.findIndex((block) => block.type === 'hero');
  if (existing < 0) return content;
  const blocks = structuredClone(content.blocks);
  const current = blocks[existing] as BlockOf<'hero'>;
  blocks[existing] = {
    ...current,
    props: {
      ...current.props,
      promoHeadline: incoming?.props.promoHeadline ?? null,
      promoSubtext: incoming?.props.promoSubtext ?? null,
    },
  };
  return { ...content, blocks };
}

function syncRichContent(content: LandingContent, mother: LandingContent): LandingContent {
  const incoming = mother.blocks.filter((block) => CONTENT_TYPES.has(block.type));
  const firstContentIndex = content.blocks.findIndex((block) => CONTENT_TYPES.has(block.type));
  const insertionIndex = firstContentIndex >= 0 ? firstContentIndex : insertIndexFor(content, 'richText');
  const removed = content.blocks.filter((block) => CONTENT_TYPES.has(block.type));
  const remaining = content.blocks.filter((block) => !CONTENT_TYPES.has(block.type));
  const reserved = new Set<string>();
  const usedRemoved = new Set<string>();
  const inserted = incoming.map((block, index) => {
    const reusable = removed.find((candidate) => candidate.id === block.id)
      ?? (block.sourceKey ? removed.find((candidate) => candidate.sourceKey === block.sourceKey) : undefined)
      ?? removed[index];
    const id = reusable && !usedRemoved.has(reusable.id) ? reusable.id : uniqueId(block.id, remaining, reserved);
    if (reusable) usedRemoved.add(reusable.id);
    reserved.add(id);
    return { ...structuredClone(block), id };
  });
  const blocks = structuredClone(remaining);
  blocks.splice(Math.min(insertionIndex, blocks.length), 0, ...inserted);
  return { ...content, blocks };
}

/**
 * Applies the selected mother modules onto a child draft. Unselected modules
 * keep every child override; selected modules become an exact copy of the
 * mother for that module. Block ids already used by the child are preserved
 * so child-only links and review references keep working.
 */
export function mergeLandingModules(
  child: LandingContent,
  mother: LandingContent,
  modules: readonly LandingSyncModule[],
): LandingContent {
  let next = structuredClone(child);
  const selected = new Set(modules);
  if (selected.has('hero')) next = syncHero(next, mother);
  if (selected.has('promo')) next = syncPromo(next, mother);
  if (selected.has('gallery')) next = syncStructuralBlock(next, mother, 'gallery');
  if (selected.has('detail')) next = syncStructuralBlock(next, mother, 'detail');
  if (selected.has('content')) next = syncRichContent(next, mother);
  if (selected.has('seo')) {
    next = { ...next, seoTitle: mother.seoTitle, seoDescription: mother.seoDescription };
  }
  return next;
}
