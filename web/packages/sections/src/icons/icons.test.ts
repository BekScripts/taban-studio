import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  generateIconsModule,
  ICON_NAMES,
} from "../../scripts/generate-icons.ts";
import { ICONS } from "./generated.ts";

describe("the generated icons", () => {
  it("are up to date with the icon package and the list of names", () => {
    const committed = readFileSync(
      new URL("./generated.ts", import.meta.url),
      "utf8",
    );
    // Compared without whitespace: the committed file is formatted.
    const squeeze = (text: string): string =>
      text.replaceAll(/[\s,]+/g, "").replaceAll('"', "");

    expect(
      squeeze(committed),
      "run `pnpm --filter @solise/sections run icons`",
    ).toBe(squeeze(generateIconsModule()));
  });

  it("hold every icon in use, each with shapes and no script or link", () => {
    expect(Object.keys(ICONS).sort()).toEqual([...ICON_NAMES].sort());
    for (const shapes of Object.values(ICONS)) {
      expect(shapes.length).toBeGreaterThan(0);
      for (const [element, attributes] of shapes) {
        expect(["path", "circle", "rect", "line"]).toContain(element);
        expect(Object.keys(attributes).join(" ")).not.toMatch(
          /href|on[a-z]+|style/,
        );
      }
    }
  });
});
