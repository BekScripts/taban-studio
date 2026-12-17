import { describe, expect, it } from "vitest";

import { sectionNames, themeVariables } from "./index";

describe("@solise/sections", () => {
  it("names the section types it draws", () => {
    expect(sectionNames).toEqual([
      "hero",
      "services",
      "about",
      "cta_band",
      "service_area_hours",
    ]);
  });

  it("exports the theme's CSS custom properties", () => {
    expect(themeVariables("clean")["--color-background"]).toBe("#ffffff");
  });
});
