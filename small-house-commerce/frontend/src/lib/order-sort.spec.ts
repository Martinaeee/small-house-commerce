import { describe, expect, it } from "vitest";
import { resolveOrderSort } from "./order-sort";

describe("resolveOrderSort", () => {
  it("defaults to newest first when the URL carries no sort", () => {
    expect(resolveOrderSort(null)).toBe("newest");
    expect(resolveOrderSort("")).toBe("newest");
    expect(resolveOrderSort("something-else")).toBe("newest");
  });

  it("keeps the explicit orderings the workbench offers", () => {
    expect(resolveOrderSort("waiting")).toBe("waiting");
    expect(resolveOrderSort("verify")).toBe("verify");
    expect(resolveOrderSort("newest")).toBe("newest");
  });
});
