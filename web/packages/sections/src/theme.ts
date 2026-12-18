/**
 * Theme tokens as CSS custom properties.
 *
 * Sections draw every colour, font, size, space and shape from these
 * properties and nothing else. Set them on a root element, for example with
 * `Object.entries(themeVariables(site.theme.id, site.theme))`.
 *
 * Naming scheme (the full table is generated in `docs/reference/themes.md`,
 * and a test checks this module against it):
 *
 * | Tokens                          | Properties                                   |
 * | ------------------------------- | -------------------------------------------- |
 * | `colours.<role>`                | `--color-<role>`, e.g. `--color-muted-text`  |
 * | `typography.heading_font` etc.  | `--font-heading`, `--font-body`,             |
 * |                                 | `--font-heading-weight`                      |
 * | `typography.*_line_height`      | `--line-height-body`, `--line-height-heading` |
 * | `typography.heading_letter_spacing` | `--tracking-heading`                     |
 * | `typography.scale.<step>`       | `--text-<step>`, a `clamp()`                 |
 * | `space[0]` … `space[6]`         | `--space-1` … `--space-7`                    |
 * | `shape.radius_<size>`           | `--radius-small`, `--radius-large`           |
 * | `layout.content_width`          | `--content-width`                            |
 * | `layout.section_space`          | `--space-section`, a `clamp()`               |
 * | `layout.text_width`             | `--text-width`                               |
 * | `shape.button_style`            | `--button-background`, `--button-text`,      |
 * |                                 | `--button-border`, `--button-radius`         |
 * | `shape.shadow`                  | `--shadow-card`, `--shadow-card-hover`       |
 *
 * Token names in snake_case become kebab-case. Values are final strings
 * (`#1e4fb8`, `1.5rem`, `700`), never `var()` chains, so an override reaches
 * the derived button properties too. Focus outlines use `--color-primary`:
 * there is no separate focus token.
 */
import { palettes, themes } from "@solise/site-types";
import type {
  PaletteId,
  ThemeColours,
  ThemeId,
  ThemeTokens,
} from "@solise/site-types";

/** A CSS custom property name. */
export type CssProperty = `--${string}`;

/** A theme as CSS custom properties, name to value. */
export type ThemeVariables = Readonly<Record<CssProperty, string>>;

/** A site file's colour overrides. `theme` from a site file fits as it is. */
export interface ThemeOverrides {
  readonly primary_colour?: string | null | undefined;
  readonly accent_colour?: string | null | undefined;
  /** A palette whose resolved colours and scrim the theme takes (ADR 0017). */
  readonly palette?: PaletteId | null | undefined;
}

/**
 * A theme's tokens before overrides: its own, or with the colours and scrim a
 * palette gives it, as `solise-domain` resolved them into the catalogue. The
 * web side never derives a palette's colours.
 *
 * @throws Error if the palette is not made for the theme: validation in
 *   Python refuses such a site file.
 */
export function baseTokens(
  themeId: ThemeId,
  palette?: PaletteId | null,
): ThemeTokens {
  const tokens = themes[themeId];
  if (palette == null) return tokens;
  const variant = palettes[palette].themes[themeId];
  if (variant === undefined) {
    throw new Error(
      `The ${palette} palette is not made for the ${themeId} theme.`,
    );
  }
  return { ...tokens, colours: variant.colours, scrim: variant.scrim };
}

const BLACK = "#000000";
const WHITE = "#ffffff";

/** The screen widths a fluid size runs between, as in solise-domain. */
const PHONE_WIDTH_PX = 375;
const DESKTOP_WIDTH_PX = 1280;
const ROOT_FONT_PX = 16;

/** A card's shadow at rest and under the pointer, for each `shape.shadow`. */
function shadows(
  shadow: ThemeTokens["shape"]["shadow"],
  colours: ThemeColours,
): { readonly rest: string; readonly hover: string } {
  switch (shadow) {
    case "subtle":
      return {
        rest: "0 1px 2px rgb(0 0 0 / 0.05), 0 2px 8px rgb(0 0 0 / 0.06)",
        hover: "0 2px 4px rgb(0 0 0 / 0.06), 0 8px 20px rgb(0 0 0 / 0.1)",
      };
    case "soft":
      return {
        rest: "0 1px 2px rgb(0 0 0 / 0.06), 0 6px 16px rgb(0 0 0 / 0.08)",
        hover: "0 2px 4px rgb(0 0 0 / 0.07), 0 12px 28px rgb(0 0 0 / 0.12)",
      };
    case "glow":
      // A dark shadow cannot be seen on a dark page: the ring carries it.
      return {
        rest: `0 0 0 1px ${colours.border}, 0 8px 24px rgb(0 0 0 / 0.5)`,
        hover: `0 0 0 1px ${colours.primary}, 0 12px 32px rgb(0 0 0 / 0.6)`,
      };
    case "flat":
      // No shadow: the card is held by its border, and a ring in the text
      // colour answers the pointer.
      return { rest: "none", hover: `0 0 0 2px ${colours.text}` };
  }
}

function linear(channel: number): number {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

/** WCAG 2.x relative luminance, the same formula as solise-domain. */
function luminance(colour: string): number {
  const red = Number.parseInt(colour.slice(1, 3), 16);
  const green = Number.parseInt(colour.slice(3, 5), 16);
  const blue = Number.parseInt(colour.slice(5, 7), 16);
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
}

function contrast(first: string, second: string): number {
  const [lighter, darker] = [luminance(first), luminance(second)].sort(
    (a, b) => b - a,
  );
  return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
}

/** Black or white, whichever reads better on `colour`. Black wins a tie. */
function bestOnColour(colour: string): string {
  return contrast(BLACK, colour) >= contrast(WHITE, colour) ? BLACK : WHITE;
}

/**
 * A theme's colours with a site file's palette and overrides applied, as
 * `resolve_theme` does in Python: the palette's colours first, then an
 * override replaces `primary` or `accent` (lowercased), and
 * its `on_` colour becomes black or white, whichever contrasts more.
 *
 * Does not check contrast: the site file is validated in Python, which rejects
 * a primary override that does not reach 4.5:1.
 */
export function resolveColours(
  themeId: ThemeId,
  overrides: ThemeOverrides = {},
): ThemeColours {
  const colours = { ...baseTokens(themeId, overrides.palette).colours };
  if (overrides.primary_colour) {
    colours.primary = overrides.primary_colour.toLowerCase();
    colours.on_primary = bestOnColour(colours.primary);
  }
  if (overrides.accent_colour) {
    colours.accent = overrides.accent_colour.toLowerCase();
    colours.on_accent = bestOnColour(colours.accent);
  }
  return colours;
}

const rem = (value: number): string => `${String(value)}rem`;

const rounded = (value: number): number => Math.round(value * 10000) / 10000;

/**
 * A fluid size as CSS: `at_phone` up to a 375px screen, `at_desktop` from a
 * 1280px one, and a straight line between, written as a `clamp()`. A size
 * that does not change is written plainly.
 */
export function fluid(size: {
  readonly at_phone: number;
  readonly at_desktop: number;
}): string {
  if (size.at_phone === size.at_desktop) return rem(size.at_phone);
  const slope =
    ((size.at_desktop - size.at_phone) * ROOT_FONT_PX) /
    (DESKTOP_WIDTH_PX - PHONE_WIDTH_PX);
  const start = size.at_phone - (slope * PHONE_WIDTH_PX) / ROOT_FONT_PX;
  return `clamp(${rem(size.at_phone)}, ${rem(rounded(start))} + ${String(rounded(slope * 100))}vw, ${rem(size.at_desktop)})`;
}

function colourVariables(colours: ThemeColours): Record<CssProperty, string> {
  return {
    "--color-background": colours.background,
    "--color-surface": colours.surface,
    "--color-text": colours.text,
    "--color-muted-text": colours.muted_text,
    "--color-border": colours.border,
    "--color-primary": colours.primary,
    "--color-on-primary": colours.on_primary,
    "--color-accent": colours.accent,
    "--color-on-accent": colours.on_accent,
  };
}

/**
 * The scrim over a cover photograph: its colour at its opacity, the text
 * colour on it, and its colour with no transparency (the letters of a button
 * filled with the text colour). Colour overrides never reach these.
 */
function scrimVariables(tokens: ThemeTokens): Record<CssProperty, string> {
  const { colour, opacity, text } = tokens.scrim;
  const channel = (start: number): string =>
    String(Number.parseInt(colour.slice(start, start + 2), 16));
  return {
    "--color-scrim": `rgb(${channel(1)} ${channel(3)} ${channel(5)} / ${String(opacity)})`,
    "--color-on-scrim": text,
    "--color-scrim-solid": colour,
  };
}

function typeVariables(tokens: ThemeTokens): Record<CssProperty, string> {
  const { typography } = tokens;
  const { scale } = typography;
  return {
    "--font-heading": typography.heading_font,
    "--font-body": typography.body_font,
    "--font-heading-weight": String(typography.heading_weight),
    "--font-small-heading":
      typography.small_heading_face === "body"
        ? typography.body_font
        : typography.heading_font,
    "--small-heading-weight":
      typography.small_heading_face === "body"
        ? "700"
        : String(typography.heading_weight),
    "--line-height-body": String(typography.body_line_height),
    "--line-height-heading": String(typography.heading_line_height),
    "--tracking-heading": `${String(typography.heading_letter_spacing)}em`,
    "--text-small": fluid(scale.small),
    "--text-body": fluid(scale.body),
    "--text-lead": fluid(scale.lead),
    "--text-subheading": fluid(scale.subheading),
    "--text-heading": fluid(scale.heading),
    "--text-display": fluid(scale.display),
  };
}

function shapeVariables(
  tokens: ThemeTokens,
  colours: ThemeColours,
): Record<CssProperty, string> {
  const { shape } = tokens;
  const shadow = shadows(shape.shadow, colours);
  return {
    "--radius-small": rem(shape.radius_small),
    "--radius-large": rem(shape.radius_large),
    "--button-background": colours.primary,
    "--button-text": colours.on_primary,
    "--button-border": colours.primary,
    "--button-radius":
      shape.button_style === "pill" ? "999px" : rem(shape.radius_small),
    "--shadow-card": shadow.rest,
    "--shadow-card-hover": shadow.hover,
  };
}

/**
 * A theme as CSS custom properties, with optional colour overrides applied.
 *
 * @param themeId - The theme in the catalogue.
 * @param overrides - The site file's `palette`, `primary_colour` and
 *   `accent_colour`.
 * @returns Every property in the naming scheme, with its final value.
 */
export function themeVariables(
  themeId: ThemeId,
  overrides: ThemeOverrides = {},
): ThemeVariables {
  const tokens = baseTokens(themeId, overrides.palette);
  const colours = resolveColours(themeId, overrides);
  const space = Object.fromEntries(
    tokens.space.map((value, index) => [
      `--space-${String(index + 1)}`,
      rem(value),
    ]),
  );
  return {
    ...colourVariables(colours),
    ...scrimVariables(tokens),
    ...typeVariables(tokens),
    ...space,
    ...shapeVariables(tokens, colours),
    "--content-width": rem(tokens.layout.content_width),
    "--space-section": fluid(tokens.layout.section_space),
    "--text-width": `${String(tokens.layout.text_width)}ch`,
  };
}

/**
 * A theme's custom properties as one CSS rule, for a `<style>` element:
 * `:root{--color-background:#ffffff;…}`. `renderPage` puts it in the head.
 *
 * The text goes into the page outside React's escaping, so every value is
 * checked first: a colour override must be a six-digit hex colour, and no
 * value may hold a character that could end the declaration, the rule or
 * the `<style>` element.
 *
 * @param selector - What the properties apply to: `:root` for a page.
 * @throws Error if an override is not `#rrggbb`, or a value is unsafe.
 */
export function themeCss(
  selector: string,
  themeId: ThemeId,
  overrides: ThemeOverrides = {},
): string {
  for (const colour of [overrides.primary_colour, overrides.accent_colour]) {
    if (colour != null && !/^#[0-9a-fA-F]{6}$/.test(colour)) {
      throw new Error(
        `A theme colour override must be written as #rrggbb, not ${JSON.stringify(colour)}.`,
      );
    }
  }
  const declarations = Object.entries(themeVariables(themeId, overrides)).map(
    ([property, value]) => {
      if (/[<>{};\\]/.test(value)) {
        throw new Error(
          `The theme value for ${property} cannot be written into a stylesheet: ${JSON.stringify(value)}.`,
        );
      }
      return `${property}:${value}`;
    },
  );
  return `${selector}{${declarations.join(";")}}`;
}
