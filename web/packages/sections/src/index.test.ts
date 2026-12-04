import { describe, expect, it } from "vitest";

import { sectionNames } from "./index";

describe("@solise/sections", () => {
  it("exports an empty section list until the first section ships", () => {
    expect(sectionNames).toEqual([]);
  });
});
