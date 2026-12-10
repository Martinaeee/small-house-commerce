import { describe, expect, it } from "vitest";
import {
  fromPuckData,
  toPuckData,
  type LandingContent,
} from "./marketing-content";

const content: LandingContent = {
  schemaVersion: 1,
  seoTitle: null,
  seoDescription: null,
  startAt: null,
  endAt: null,
  blocks: [
    { id: "buy", type: "buy", sourceKey: null, props: {} },
    {
      id: "detail",
      type: "detail",
      sourceKey: null,
      props: {
        media: [
          { url: "/uploads/a.jpg", type: "IMAGE", altText: null, optionValueId: null, variantId: null, groupKey: "set-1" },
          { url: "/uploads/b.jpg", type: "IMAGE", altText: null, optionValueId: null, variantId: null, groupKey: "set-1" },
          { url: "/uploads/c.jpg", type: "IMAGE", altText: null, optionValueId: null, variantId: null },
        ],
      },
    },
  ],
};

describe("landing editor content round trip", () => {
  it("keeps detail carousel groups and leaves ungrouped rows unchanged", () => {
    const result = fromPuckData(toPuckData(content));
    const detail = result.blocks.find((block) => block.type === "detail");
    if (!detail || detail.type !== "detail") throw new Error("detail block missing");

    expect(detail.props.media[0]).toMatchObject({ groupKey: "set-1" });
    expect(detail.props.media[1]).toMatchObject({ groupKey: "set-1" });
    expect(detail.props.media[2]).not.toHaveProperty("groupKey");
  });
});
