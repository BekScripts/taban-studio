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
 * | `typography.scale.<step>`       | `--text-<step>`, e.g. `--text-display`       |
 * | `space[0]` … `space[6]`         | `--space-1` … `--space-7`                    |
 * | `shape.radius_<size>`           | `--radius-small`, `--radius-large`           |
 * | `layout.content_width`          | `--content-width`                            |
 * | `shape.button_style`            | `--button-background`, `--button-text`,      |
 * |                                 | `--button-border`, `--button-radius`         |
 * | `shape.shadow`                  | `--shadow-card`                              |
 *
 * Token names in snake_case become kebab-case. Values are final strings
 * (`#1e4fb8`, `1.5rem`, `700`), never `var()` chains, so an override reaches
 * the derived button properties too. Focus outlines use `--color-primary`:
 * there is no separate focus token.
 */
import { themes } from "@solise/site-types";
import type { ThemeColours, ThemeId, ThemeTokens } from "@solise/site-types";

/** A CSS custom property name. */
export type CssProperty = `--${string}`;

/** A theme as CSS custom properties, name to value. */
export type ThemeVariables = Readonly<Record<CssProperty, string>>;

/** A site file's colour overrides. `theme` from a site file fits as it is. */
export interface ThemeOverrides {
  readonly primary_colour?: string | null | undefined;
  readonly accent_colour?: string | null | undefined;
}

const BLACK = "#000000";
const WHITE = "#ffffff";

const SOFT_SHADOW = "0 1px 2px rgb(0 0 0 / 0.06), 0 6px 16px rgb(0 0 0 / 0.08)";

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
 * A theme's colours with a site file's overrides applied, as `resolve_theme`
 * does in Python: an override replaces `primary` or `accent` (lowercased), and
 * its `on_` colour becomes black or white, whichever contrasts more.
 *
 * Does not check contrast: the site file is validated in Python, which rejects
 * a primary override that does not reach 4.5:1.
 */
export function resolveColours(
  themeId: ThemeId,
  overrides: ThemeOverrides = {},
): ThemeColours {
  const colours = { ...themes[themeId].colours };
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

function typeVariables(tokens: ThemeTokens): Record<CssProperty, string> {
  const { typography } = tokens;
  const { scale } = typography;
  return {
    "--font-heading": typography.heading_font,
    "--font-body": typography.body_font,
    "--font-heading-weight": String(typography.heading_weight),
    "--line-height-body": String(typography.body_line_height),
    "--line-height-heading": String(typography.heading_line_height),
    "--text-small": rem(scale.small),
    "--text-body": rem(scale.body),
    "--text-lead": rem(scale.lead),
    "--text-subheading": rem(scale.subheading),
    "--text-heading": rem(scale.heading),
    "--text-display": rem(scale.display),
  };
}

function shapeVariables(
  tokens: ThemeTokens,
  colours: ThemeColours,
): Record<CssProperty, string> {
  const { shape } = tokens;
  const outline = shape.button_style === "outline";
  return {
    "--radius-small": rem(shape.radius_small),
    "--radius-large": rem(shape.radius_large),
    "--button-background": outline ? "transparent" : colours.primary,
    "--button-text": outline ? colours.primary : colours.on_primary,
    "--button-border": colours.primary,
    "--button-radius":
      shape.button_style === "pill" ? "999px" : rem(shape.radius_small),
    "--shadow-card": shape.shadow === "soft" ? SOFT_SHADOW : "none",
  };
}

/**
 * A theme as CSS custom properties, with optional colour overrides applied.
 *
 * @param themeId - The theme in the catalogue.
 * @param overrides - The site file's `primary_colour` and `accent_colour`.
 * @returns Every property in the naming scheme, with its final value.
 */
export function themeVariables(
  themeId: ThemeId,
  overrides: ThemeOverrides = {},
): ThemeVariables {
  const tokens = themes[themeId];
  const colours = resolveColours(themeId, overrides);
  const space = Object.fromEntries(
    tokens.space.map((value, index) => [
      `--space-${String(index + 1)}`,
      rem(value),
    ]),
  );
  return {
    ...colourVariables(colours),
    ...typeVariables(tokens),
    ...space,
    ...shapeVariables(tokens, colours),
    "--content-width": rem(tokens.layout.content_width),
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
