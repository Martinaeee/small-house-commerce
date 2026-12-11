import { describe, expect, it, vi } from 'vitest';
import { CategoriesService } from './categories.service.js';

const category = (
  id: string,
  parentId: string | null,
  name: string,
  sortOrder: number,
) => ({
  id,
  parentId,
  name,
  slug: id,
  sortOrder,
  imageUrl: null,
  status: 'ACTIVE' as const,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
});

describe('CategoriesService.storefrontTree', () => {
  it('rolls active product counts up each subtree and keeps empty categories', async () => {
    const prisma = {
      category: {
        findMany: vi.fn(async () => [
          category('root', null, 'Storage', 0),
          category('leaf-a', 'root', 'Cabinets', 1),
          category('leaf-b', 'root', 'Wardrobes', 2),
          category('empty-root', null, 'Empty', 10),
        ]),
      },
      product: {
        groupBy: vi.fn(async () => [
          { categoryId: 'leaf-a', _count: { _all: 2 } },
          { categoryId: 'root', _count: { _all: 1 } },
        ]),
      },
      heroStyle: { findMany: vi.fn(async () => []) },
    };

    const tree = await new CategoriesService(prisma as never).storefrontTree();

    expect(tree.map((node) => node.slug)).toEqual(['root', 'empty-root']);
    expect(tree[0].activeProductCount).toBe(3);
    expect(tree[0].children.map((node) => node.slug)).toEqual(['leaf-a', 'leaf-b']);
    expect(tree[0].children[0].activeProductCount).toBe(2);
    expect(tree[0].children[1].activeProductCount).toBe(0);
    expect(tree[1].activeProductCount).toBe(0);
  });
});
