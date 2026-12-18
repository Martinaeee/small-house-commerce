import { describe, expect, it } from "vitest";
import type { Category, Collection } from "./api";
import { buildNav } from "./nav";
import type { PublicStorefrontShell } from "./storefront-shell-api";

function category(
  id: string,
  activeProductCount: number | undefined,
  children: Category[] = [],
): Category {
  return {
    id,
    name: id,
    slug: id,
    imageUrl: null,
    ...(activeProductCount === undefined ? {} : { activeProductCount }),
    children,
  };
}

const collections: Collection[] = [];

function headerItem(categoryId: string): PublicStorefrontShell["header"]["items"][number] {
  return {
    id: `header-${categoryId}`,
    kind: "CATEGORY_ROOT",
    categoryId,
    label: categoryId,
  };
}

describe("buildNav category visibility", () => {
  it("hides empty roots and empty children from the fallback navigation", () => {
    const roots = [
      category("storage", 2, [
        category("cabinets", 2),
        category("wardrobes", 0),
      ]),
      category("empty-root", 0, [category("empty-leaf", 0)]),
    ];

    const nav = buildNav(roots, collections, null);

    expect(nav.map((item) => (item.kind === "tree" ? item.root.slug : item.href))).toEqual([
      "storage",
    ]);
    const storage = nav[0];
    if (storage.kind !== "tree") throw new Error("storage is not a tree");
    expect(storage.root.children.map((child) => child.slug)).toEqual(["cabinets"]);
  });

  it("drops a configured category-root item when its subtree has no active products", () => {
    const roots = [category("storage", 2), category("empty-root", 0)];

    const nav = buildNav(
      roots,
      collections,
      [headerItem("empty-root"), headerItem("storage")],
    );

    expect(nav).toHaveLength(1);
    expect(nav[0]).toMatchObject({ kind: "tree", label: "storage" });
  });

  it("keeps categories visible when an older API omits the count", () => {
    const roots = [category("legacy", undefined, [category("legacy-child", undefined)])];

    const nav = buildNav(roots, collections, null);

    expect(nav).toHaveLength(1);
    const root = nav[0];
    if (root.kind !== "tree") throw new Error("legacy is not a tree");
    expect(root.root.children.map((child) => child.slug)).toEqual(["legacy-child"]);
  });
});
