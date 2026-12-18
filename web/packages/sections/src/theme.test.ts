import { readFileSync } from "node:fs";

import { themes } from "@solise/site-types";
import type { SiteFile, ThemeColours, ThemeId } from "@solise/site-types";
import { describe, expect, it } from "vitest";

import { resolveColours, themeCss, themeVariables } from "./index";
import { fluid } from "./theme.ts";

const root = new URL("../../../../", import.meta.url);

function read(path: string): string {
  return readFileSync(new URL(path, root), "utf8");
}

interface OverrideCase {
  name: string;
  theme: SiteFile["theme"];
  colours: ThemeColours;
}

const themeIds = Object.keys(themes) as ThemeId[];
const cases = JSON.parse(
  read("contracts/theme-override-cases.json"),
) as OverrideCase[];

/** Every `--property` named in the generated reference page. */
const documented = [
  ...new Set(
    [...read("docs/reference/themes.md").matchAll(/`(--[a-z0-9-]+)`/g)].map(
      (match) => match[1],
    ),
  ),
].sort();

describe("themeVariables", () => {
  it("documents a property set to check against", () => {
    expect(documented).toContain("--color-primary");
    expect(documented).toContain("--shadow-card");
  });

  it.each(themeIds)(
    "gives %s exactly the documented properties, none empty",
    (id) => {
      const variables = themeVariables(id);

      expect(Object.keys(variables).sort()).toEqual(documented);
      expect(Object.values(variables).filter((value) => value === "")).toEqual(
        [],
      );
    },
  );

  it("writes sizes in rem and weights and line heights unitless", () => {
    const variables = themeVariables("clean");

    expect(variables["--space-3"]).toBe("0.75rem");
    expect(variables["--content-width"]).toBe("72rem");
    expect(variables["--font-heading-weight"]).toBe("700");
    expect(variables["--line-height-body"]).toBe("1.6");
    expect(variables["--tracking-heading"]).toBe("-0.02em");
    expect(variables["--text-width"]).toBe("68ch");
  });

  it("writes a size that does not change plainly, and one that grows as a clamp()", () => {
    const variables = themeVariables("clean");

    expect(variables["--text-small"]).toBe("0.875rem");
    expect(variables["--text-display"]).toMatch(
      /^clamp\(2\.125rem, [\d.]+rem \+ [\d.]+vw, 3\.375rem\)$/,
    );
    expect(variables["--space-section"]).toMatch(
      /^clamp\(2\.5rem, .+, 5rem\)$/,
    );
  });

  it.each(themeIds)(
    "makes every fluid size in %s reach its two ends at 375px and 1280px",
    (id) => {
      const { scale } = themes[id].typography;
      const sizes = [
        scale.small,
        scale.body,
        scale.lead,
        scale.subheading,
        scale.heading,
        scale.display,
        themes[id].layout.section_space,
      ];

      for (const size of sizes) {
        const css = fluid(size);
        const line =
          /^clamp\(([\d.]+)rem, (-?[\d.]+)rem \+ ([\d.]+)vw, ([\d.]+)rem\)$/.exec(
            css,
          );
        if (line === null) {
          expect(css).toBe(`${String(size.at_phone)}rem`);
          expect(size.at_desktop).toBe(size.at_phone);
          continue;
        }
        const at = (width: number): number =>
          (Number(line[2]) * 16 + (Number(line[3]) / 100) * width) / 16;
        expect(Number(line[1])).toBe(size.at_phone);
        expect(Number(line[4])).toBe(size.at_desktop);
        expect(at(375)).toBeCloseTo(size.at_phone, 2);
        expect(at(1280)).toBeCloseTo(size.at_desktop, 2);
      }
    },
  );

  it.each(themeIds)("fills the primary button in %s", (id) => {
    const variables = themeVariables(id);

    expect(variables["--button-background"]).toBe(themes[id].colours.primary);
    expect(variables["--button-text"]).toBe(themes[id].colours.on_primary);
    expect(variables["--button-border"]).toBe(themes[id].colours.primary);
    expect(variables["--button-background"]).not.toBe("transparent");
  });

  it("gives a solid button small corners and a pill fully rounded ends", () => {
    expect(themeVariables("clean")["--button-radius"]).toBe("0.25rem");
    expect(themeVariables("warm")["--button-radius"]).toBe("999px");
  });

  it("gives cards a shadow in every theme but a flat one, and a change under the pointer", () => {
    for (const id of themeIds) {
      const variables = themeVariables(id);

      expect(variables["--shadow-card"] === "none").toBe(
        themes[id].shape.shadow === "flat",
      );
      expect(variables["--shadow-card-hover"]).not.toBe(
        variables["--shadow-card"],
      );
    }
    // A flat card is held by its border; under the pointer, a ring in the
    // text colour.
    expect(themeVariables("editorial")["--shadow-card-hover"]).toBe(
      `0 0 0 2px ${themes.editorial.colours.text}`,
    );
    expect(themeVariables("clean")["--shadow-card"]).toContain(
      "rgb(0 0 0 / 0.06)",
    );
    expect(themeVariables("warm")["--shadow-card"]).toContain(
      "rgb(0 0 0 / 0.08)",
    );
  });

  it("draws the bold theme's card as a ring that reads on a dark page", () => {
    const variables = themeVariables("bold");

    expect(variables["--shadow-card"]).toContain(
      `0 0 0 1px ${themes.bold.colours.border}`,
    );
    expect(variables["--shadow-card-hover"]).toContain(
      `0 0 0 1px ${themes.bold.colours.primary}`,
    );
  });

  it("applies a primary override to the colour and the derived button", () => {
    const variables = themeVariables("clean", { primary_colour: "#FFD23F" });

    expect(variables["--color-primary"]).toBe("#ffd23f");
    expect(variables["--color-on-primary"]).toBe("#000000");
    expect(variables["--button-background"]).toBe("#ffd23f");
    expect(variables["--button-text"]).toBe("#000000");
  });

  it("keeps the bold theme's button filled under a primary override", () => {
    const variables = themeVariables("bold", { primary_colour: "#e0f0ff" });

    expect(variables["--button-background"]).toBe("#e0f0ff");
    expect(variables["--button-text"]).toBe("#000000");
  });

  it("applies an accent override", () => {
    const variables = themeVariables("warm", { accent_colour: "#3ddc97" });

    expect(variables["--color-accent"]).toBe("#3ddc97");
    expect(variables["--color-on-accent"]).toBe("#000000");
    expect(variables["--color-primary"]).toBe(themes.warm.colours.primary);
  });

  it("treats null overrides, as a site file may write them, as none", () => {
    expect(
      themeVariables("clean", { primary_colour: null, accent_colour: null }),
    ).toEqual(themeVariables("clean"));
  });

  it("never changes the catalogue", () => {
    themeVariables("clean", { primary_colour: "#000000" });

    expect(themes.clean.colours.primary).toBe("#1e4fb8");
  });
});

describe("override parity with Python's resolve_theme", () => {
  it("has cases for both valid samples and every theme", () => {
    const names = cases.map((entry) => entry.name);

    expect(names).toContain("sample full.json");
    expect(names).toContain("sample minimal.json");
    expect(new Set(cases.map((entry) => entry.theme.id))).toEqual(
      new Set(themeIds),
    );
  });

  it.each(cases.map((entry) => [entry.name, entry] as const))(
    "%s resolves to the same colours",
    (_name, entry) => {
      expect(resolveColours(entry.theme.id, entry.theme)).toEqual(
        entry.colours,
      );
    },
  );

  it.each(cases.map((entry) => [entry.name, entry] as const))(
    "%s sets the same colour properties",
    (_name, entry) => {
      const variables = themeVariables(entry.theme.id, entry.theme);

      expect(variables["--color-primary"]).toBe(entry.colours.primary);
      expect(variables["--color-on-primary"]).toBe(entry.colours.on_primary);
      expect(variables["--color-accent"]).toBe(entry.colours.accent);
      expect(variables["--color-on-accent"]).toBe(entry.colours.on_accent);
    },
  );
});

describe("themeCss", () => {
  it("writes every property as one rule for the selector", () => {
    const css = themeCss(":root", "warm");
    const variables = themeVariables("warm");

    expect(css.startsWith(":root{")).toBe(true);
    expect(css.endsWith("}")).toBe(true);
    for (const [property, value] of Object.entries(variables)) {
      expect(css).toContain(`${property}:${value}`);
    }
    expect(css.match(/\{|\}/g)).toHaveLength(2);
  });

  it("applies colour overrides", () => {
    expect(themeCss(":root", "clean", { primary_colour: "#FFD23F" })).toContain(
      "--color-primary:#ffd23f;",
    );
  });

  it.each(["red", "#fff", "#12345g", "#123456;color:red", "</style>"])(
    "refuses the override %s",
    (colour) => {
      expect(() =>
        themeCss(":root", "clean", { primary_colour: colour }),
      ).toThrow(/must be written as #rrggbb/);
      expect(() =>
        themeCss(":root", "clean", { accent_colour: colour }),
      ).toThrow(/must be written as #rrggbb/);
    },
  );
});

describe("contrast on both tones, and on the primary button", () => {
  function luminance(hex: string): number {
    const [red, green, blue] = [1, 3, 5].map((start) => {
      const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
      return value <= 0.04045
        ? value / 12.92
        : ((value + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  }
  function contrast(first: string, second: string): number {
    const [light, dark] = [luminance(first), luminance(second)].sort(
      (a, b) => b - a,
    ) as [number, number];
    return (light + 0.05) / (dark + 0.05);
  }

  /** The cases Python accepts: a primary that reads on both backgrounds. */
  const accepted = cases.filter((entry) => {
    const { background, surface } = themes[entry.theme.id].colours;
    return (
      contrast(entry.colours.primary, background) >= 4.5 &&
      contrast(entry.colours.primary, surface) >= 4.5
    );
  });

  it.each(accepted.map((entry) => [entry.name, entry] as const))(
    "%s: text, muted text, the primary and icons read on both tones",
    (_name, entry) => {
      // Sections alternate between the two tones and cards take the other
      // one, so every text colour meets every tone.
      for (const tone of [entry.colours.background, entry.colours.surface]) {
        for (const colour of [
          entry.colours.text,
          entry.colours.muted_text,
          entry.colours.primary,
        ]) {
          expect(
            contrast(colour, tone),
            `${colour} on ${tone}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    },
  );

  it.each(themeIds)(
    "%s: a field's border reads on both tones, at 3:1 or more",
    (id) => {
      const { colours } = themes[id];

      for (const tone of [colours.background, colours.surface]) {
        expect(contrast(colours.muted_text, tone)).toBeGreaterThanOrEqual(3);
      }
    },
  );

  it("has accepted override cases in every theme to check", () => {
    expect(accepted.length).toBeGreaterThan(themeIds.length);
    expect(new Set(accepted.map((entry) => entry.theme.id))).toEqual(
      new Set(themeIds),
    );
  });

  it.each(accepted.map((entry) => [entry.name, entry] as const))(
    "%s: the button's text on its fill is at least 4.5:1",
    (_name, entry) => {
      const variables = themeVariables(entry.theme.id, entry.theme);
      const fill = variables["--button-background"] ?? "";
      const text = variables["--button-text"] ?? "";

      expect(fill).toBe(entry.colours.primary);
      expect(contrast(text, fill)).toBeGreaterThanOrEqual(4.5);
    },
  );
});
