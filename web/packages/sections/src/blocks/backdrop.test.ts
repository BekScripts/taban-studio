/**
 * The text-over-image rule, checked by arithmetic. axe-core cannot measure
 * contrast against an image, so for every panel text can sit on over a
 * picture, the panel is blended at its opacity over the two extreme pixels
 * the picture could show there, pure white and pure black, and every colour
 * drawn on the panel must reach its minimum against both results. This runs
 * for every theme and every accepted colour override.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { palettes as PALETTES, themes } from "@solise/site-types";
import type { PaletteId, ThemeColours, ThemeId } from "@solise/site-types";
import { describe, expect, it } from "vitest";

import { themeVariables } from "../theme.ts";

import { PANELS } from "./backdrop.tsx";

type Rgb = readonly [number, number, number];

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

function rgb(hex: string): Rgb {
  return [1, 3, 5].map((start) =>
    Number.parseInt(hex.slice(start, start + 2), 16),
  ) as unknown as Rgb;
}

/** A colour at `opacity` composited over `under`, as the browser does. */
function blend(over: Rgb, opacity: number, under: Rgb): Rgb {
  return over.map(
    (channel, index) => opacity * channel + (1 - opacity) * (under[index] ?? 0),
  ) as unknown as Rgb;
}

/** WCAG 2.x relative luminance. */
function luminance(colour: Rgb): number {
  const [red, green, blue] = colour.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as unknown as Rgb;
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first: Rgb, second: Rgb): number {
  const [lighter, darker] = [luminance(first), luminance(second)].sort(
    (a, b) => b - a,
  );
  return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
}

interface OverrideCase {
  readonly name: string;
  readonly colours: ThemeColours;
}

const root = join(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const overrideCases = JSON.parse(
  readFileSync(join(root, "contracts/theme-override-cases.json"), "utf8"),
) as OverrideCase[];

/**
 * A site file is only valid when its primary colour reaches 4.5:1 against
 * the theme's background and surface (an accent override is always valid:
 * accent is only a fill). The override cases include rejected ones, which
 * can never be rendered, so they are left out.
 */
function accepted({ colours }: OverrideCase): boolean {
  const primary = rgb(colours.primary);
  return (
    contrast(primary, rgb(colours.background)) >= 4.5 &&
    contrast(primary, rgb(colours.surface)) >= 4.5
  );
}

const palettes: (readonly [string, ThemeColours])[] = [
  ...(Object.keys(themes) as ThemeId[]).map(
    (id) => [`${id}, as designed`, themes[id].colours] as const,
  ),
  ...overrideCases
    .filter(accepted)
    .map((testCase) => [testCase.name, testCase.colours] as const),
];

describe("the override cases", () => {
  it("include accepted primary overrides in every theme", () => {
    expect(palettes.length).toBeGreaterThan(Object.keys(themes).length + 10);
    expect(palettes.map(([name]) => name)).toContain("bold primary #ffcc00");
    expect(palettes.map(([name]) => name)).not.toContain(
      "clean primary #ffffff",
    );
  });
});

describe.each(Object.entries(PANELS))("the %s panel", (_name, panel) => {
  it("is solid, unless a translucent fill has been checked here", () => {
    expect(panel.opacity).toBeGreaterThan(0);
    expect(panel.opacity).toBeLessThanOrEqual(1);
  });

  it.each(palettes)(
    "keeps every colour on it readable over any picture: %s",
    (_palette, colours) => {
      const fill = rgb(colours[panel.fill]);
      const extremes = [
        blend(fill, panel.opacity, WHITE),
        blend(fill, panel.opacity, BLACK),
      ];
      for (const [foreground, minimum] of panel.foregrounds) {
        for (const under of extremes) {
          const ratio = contrast(rgb(colours[foreground]), under);
          expect(
            ratio,
            `${foreground} on ${panel.fill}`,
          ).toBeGreaterThanOrEqual(minimum);
        }
      }
    },
  );
});

describe.each(Object.keys(themes) as (keyof typeof themes)[])(
  "the %s theme's scrim over a cover photograph",
  (id) => {
    const { colour, opacity, text } = themes[id].scrim;
    const extremes = [
      ["a pure white pixel", blend(rgb(colour), opacity, WHITE)],
      ["a pure black pixel", blend(rgb(colour), opacity, BLACK)],
    ] as const;

    it.each(extremes)(
      "keeps its text at 4.5:1 or more over %s",
      (_label, under) => {
        expect(contrast(rgb(text), under)).toBeGreaterThanOrEqual(4.5);
      },
    );

    it.each(extremes)(
      "keeps the button's fill at 4.5:1 or more against the scrim over %s",
      (_label, under) => {
        // The button on a scrim is filled with the scrim's text colour, so
        // it stands out from the scrim exactly as the text does.
        expect(contrast(rgb(text), under)).toBeGreaterThanOrEqual(4.5);
      },
    );

    it("letters the button in the scrim's own colour, solid, at 4.5:1 or more", () => {
      expect(contrast(rgb(colour), rgb(text))).toBeGreaterThanOrEqual(4.5);
    });

    it("is the same whatever colours a site file overrides", () => {
      const plain = themeVariables(id);
      const overridden = themeVariables(id, {
        primary_colour: "#123456",
        accent_colour: "#fedcba",
      });

      for (const property of [
        "--color-scrim",
        "--color-on-scrim",
        "--color-scrim-solid",
      ] as const) {
        expect(overridden[property]).toBe(plain[property]);
      }
      expect(plain["--color-on-scrim"]).toBe(text);
      expect(plain["--color-scrim-solid"]).toBe(colour);
      const [red, green, blue] = rgb(colour);
      expect(plain["--color-scrim"]).toBe(
        `rgb(${String(red)} ${String(green)} ${String(blue)} / ${String(opacity)})`,
      );
    });

    it("is dark enough to count as a veil, not a tint", () => {
      expect(opacity).toBeGreaterThanOrEqual(0.5);
      expect(luminance(rgb(colour))).toBeLessThan(0.05);
    });
  },
);

describe.each(Object.keys(themes) as (keyof typeof themes)[])(
  "the %s theme's pause and play button over a background video",
  (id) => {
    // The button sits in the cover hero, over the scrim that covers the
    // whole video: filled with the scrim's text colour, its icon in the
    // scrim's own colour, solid, and its focus outline in the scrim's text
    // colour (ADR 0013, 0015). Overrides never reach these colours.
    const { colour, opacity, text } = themes[id].scrim;
    const extremes = [
      ["a pure white frame", blend(rgb(colour), opacity, WHITE)],
      ["a pure black frame", blend(rgb(colour), opacity, BLACK)],
    ] as const;

    it.each(extremes)(
      "stands out from the scrim over %s: its fill at 4.5:1 or more",
      (_label, under) => {
        expect(contrast(rgb(text), under)).toBeGreaterThanOrEqual(4.5);
      },
    );

    it.each(extremes)(
      "shows its focus outline over the scrim over %s at 3:1 or more",
      (_label, under) => {
        expect(contrast(rgb(text), under)).toBeGreaterThanOrEqual(3);
      },
    );

    it("draws its icon on its fill at 4.5:1 or more", () => {
      expect(contrast(rgb(colour), rgb(text))).toBeGreaterThanOrEqual(4.5);
    });
  },
);

// Every palette, over every theme it is made for (ADR 0017): the same checks
// as a theme's own colours, from the colours the site really draws.
const PALETTE_VARIANTS = (Object.keys(PALETTES) as PaletteId[]).flatMap(
  (palette) =>
    (Object.keys(PALETTES[palette].themes) as ThemeId[]).map(
      (theme) => [palette, theme] as const,
    ),
);

describe.each(PALETTE_VARIANTS)(
  "the %s palette in the %s theme",
  (palette, theme) => {
    const variant = PALETTES[palette].themes[theme];
    if (variant === undefined) {
      throw new Error(`No ${palette} variant for ${theme}.`);
    }
    const { colours, scrim } = variant;
    const variables = themeVariables(theme, { palette });

    it("draws the colours and scrim the catalogue gives it", () => {
      expect(variables["--color-background"]).toBe(colours.background);
      expect(variables["--color-primary"]).toBe(colours.primary);
      expect(variables["--color-scrim-solid"]).toBe(scrim.colour);
    });

    it("passes every contrast pair, the primary button and the field borders included", () => {
      for (const check of variant.contrast) {
        expect(
          check.ratio,
          `${check.foreground} on ${check.background}`,
        ).toBeGreaterThanOrEqual(check.minimum);
      }
      // Form fields are bordered in muted text: 3:1 or more against the page.
      expect(
        contrast(rgb(colours.muted_text), rgb(colours.background)),
      ).toBeGreaterThanOrEqual(3);
      expect(
        contrast(rgb(colours.on_primary), rgb(colours.primary)),
      ).toBeGreaterThanOrEqual(4.5);
    });

    it.each([
      ["a pure white pixel", WHITE],
      ["a pure black pixel", BLACK],
    ] as const)(
      "keeps the scrim's text at 4.5:1 or more over %s",
      (_label, pixel) => {
        expect(
          contrast(
            rgb(scrim.text),
            blend(rgb(scrim.colour), scrim.opacity, pixel),
          ),
        ).toBeGreaterThanOrEqual(4.5);
      },
    );

    it("letters the scrim button and the video toggle at 4.5:1 or more, and is a veil", () => {
      expect(
        contrast(rgb(scrim.colour), rgb(scrim.text)),
      ).toBeGreaterThanOrEqual(4.5);
      expect(luminance(rgb(scrim.colour))).toBeLessThan(0.05);
      expect(scrim.opacity).toBeGreaterThanOrEqual(0.5);
    });
  },
);

describe("the worst-case arithmetic", () => {
  it("fails a translucent dark overlay too weak for white text", () => {
    const overlay = blend(BLACK, 0.4, WHITE);

    expect(contrast(WHITE, overlay)).toBeLessThan(4.5);
  });

  it("passes a dark overlay strong enough for white text", () => {
    const overlay = blend(BLACK, 0.6, WHITE);

    expect(contrast(WHITE, overlay)).toBeGreaterThanOrEqual(4.5);
  });
});
