import { describe, expect, it } from "vitest";

import { sectionNames, themeVariables } from "./index";

describe("@solise/sections", () => {
  it("exports an empty section list until the first section ships", () => {
    expect(sectionNames).toEqual([]);
  });

  it("exports the theme's CSS custom properties", () => {
    expect(themeVariables("clean")["--color-background"]).toBe("#ffffff");
  });
});
