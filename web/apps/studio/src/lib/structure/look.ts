/**
 * The Look form: the theme, its palette, the primary and accent colour
 * overrides, and motion.
 *
 * Pure. The action asks the API whether a choice reads well
 * (`checkThemeContrast`) and hands the answer in; nothing here works out a
 * contrast ratio. When the answer says the palette isn't made for the theme,
 * or the primary colour fails, nothing is saved: the form shows the problem
 * and the ways out, and the team chooses. An override is never dropped or
 * changed without that choice.
 */
import type { ThemeContrastOut } from "@taban/services";

import { readText } from "../forms.ts";
import { isRecord, own } from "../site-editor/draft.ts";
import type { Json, JsonObject } from "../site-editor/schema.ts";

import type { Named } from "./catalogue.ts";
import {
  THEMES,
  isMotion,
  isPalette,
  isTheme,
  paletteLabel,
  palettesFor,
} from "./catalogue.ts";

/** The Look form's values, as typed. Empty means "none". */
export interface LookValues {
  readonly theme: string;
  readonly palette: string;
  readonly primary: string;
  readonly accent: string;
  readonly motion: string;
}

/** A field of the Look form. */
export type LookField = keyof LookValues;

/** Each field's name in the form: its place in the site file. */
export const LOOK_NAMES: Readonly<Record<LookField, string>> = {
  theme: "theme.id",
  palette: "theme.palette",
  primary: "theme.primary_colour",
  accent: "theme.accent_colour",
  motion: "theme.motion",
};

const COLOUR = /^#[0-9a-fA-F]{6}$/;

function text(value: Json | undefined): string {
  return typeof value === "string" ? value : "";
}

/** The site's theme, as the form shows it. */
export function lookOf(site: JsonObject): LookValues {
  const theme = own<Json>(site, "theme");
  const saved: JsonObject = isRecord(theme) ? theme : {};
  return {
    theme: text(own(saved, "id")),
    palette: text(own(saved, "palette")),
    primary: text(own(saved, "primary_colour")),
    accent: text(own(saved, "accent_colour")),
    motion: text(own(saved, "motion")) || "none",
  };
}

/** What a post said, and what is wrong with it, by field. */
export interface ReadLook {
  readonly values: LookValues;
  readonly errors: ReadonlyMap<LookField, string>;
}

/** Reads the Look form. Every value is bounded, and checked against the catalogue. */
export function readLook(form: FormData): ReadLook {
  const read = (field: LookField, max: number) =>
    readText(form, LOOK_NAMES[field], max).value;
  const values: LookValues = {
    theme: read("theme", 32),
    palette: read("palette", 32),
    primary: read("primary", 16),
    accent: read("accent", 16),
    motion: read("motion", 16),
  };
  const errors = new Map<LookField, string>();
  if (!isTheme(values.theme)) errors.set("theme", "Choose one of the themes.");
  if (values.palette !== "" && !isPalette(values.palette)) {
    errors.set("palette", "Choose one of the palettes.");
  }
  for (const field of ["primary", "accent"] as const) {
    if (values[field] !== "" && !COLOUR.test(values[field])) {
      errors.set(
        field,
        "Write a colour as # and six hex digits, as #1f6b3a, or leave it empty.",
      );
    }
  }
  if (!isMotion(values.motion)) errors.set("motion", "Choose one.");
  return { values, errors };
}

/** The theme choice to ask the API about. */
export function contrastQuestion(values: LookValues) {
  return {
    id: values.theme as ThemeContrastOut["theme"],
    palette:
      values.palette === ""
        ? null
        : (values.palette as NonNullable<ThemeContrastOut["palette"]>),
    primary_colour: values.primary === "" ? null : values.primary,
    accent_colour: values.accent === "" ? null : values.accent,
  };
}

/** Whether the API's answer lets the choice be saved as it is. */
export function passes(answer: ThemeContrastOut): boolean {
  return answer.palette_allowed && answer.primary?.passes !== false;
}

/** One way out of a failing choice, as a button. */
export interface PanelChoice {
  readonly intent:
    "use-shade" | "use-as-accent" | "remove-primary" | "keep-old-theme";
  readonly label: string;
  /** A colour shown beside it, as a swatch and in words. */
  readonly swatch?: string;
  readonly hint?: string;
}

/** Why a choice can't be saved, and what the team can do. */
export interface Panel {
  readonly title: string;
  readonly message: string;
  readonly choices: readonly PanelChoice[];
  /** The palettes the team may pick instead; empty when that doesn't help. */
  readonly palettes: readonly Named[];
}

function themeLabel(id: string): string {
  return THEMES.find((theme) => theme.id === id)?.label ?? id;
}

function inTheme(values: Pick<LookValues, "theme" | "palette">): string {
  return values.palette === ""
    ? `the ${themeLabel(values.theme)} theme`
    : `the ${themeLabel(values.theme)} theme with the ${paletteLabel(values.palette)} palette`;
}

/** The ratios in words: "1.51:1 against the background (#ffffff)". */
function ratios(primary: NonNullable<ThemeContrastOut["primary"]>): string {
  return primary.checks
    .filter((check) => !check.passes)
    .map(
      (check) =>
        `${String(check.ratio)}:1 against the ${check.against} (${check.against_colour})`,
    )
    .join(" and ");
}

/**
 * The problem panel for a choice the API says can't be saved, or undefined
 * if it can. `saved` is the version's look, for "keep the old theme".
 */
export function panelFor(
  values: LookValues,
  answer: ThemeContrastOut,
  saved: LookValues,
): Panel | undefined {
  if (passes(answer)) return undefined;
  const keep: PanelChoice[] =
    saved.theme === values.theme && saved.palette === values.palette
      ? []
      : [
          {
            intent: "keep-old-theme",
            label: `Keep ${inTheme(saved)}`,
            hint: "Your colours stay as they are.",
          },
        ];
  const palettes = palettesFor(values.theme).filter(
    (palette) => palette.id !== values.palette,
  );
  if (!answer.palette_allowed) {
    return {
      title: "That palette isn't made for this theme",
      message: `The ${paletteLabel(values.palette)} palette isn't made for the ${themeLabel(values.theme)} theme. Pick a palette made for it, use the theme's own colours, or keep the theme you had. Nothing is saved until you choose and press Save.`,
      choices: keep,
      palettes,
    };
  }
  const primary = answer.primary;
  if (primary === null) return undefined;
  const choices: PanelChoice[] = [];
  const shade = primary.passing_primary_shade;
  if (shade !== null && shade !== primary.colour) {
    choices.push({
      intent: "use-shade",
      label: `Use ${shade} instead`,
      swatch: shade,
      hint: "The nearest shade of the same colour that reads well.",
    });
  }
  if (primary.may_use_as_accent) {
    choices.push({
      intent: "use-as-accent",
      label: `Use ${primary.colour} as the accent`,
      swatch: primary.colour,
      hint:
        values.accent === "" || values.accent.toLowerCase() === primary.colour
          ? "The accent is only ever a fill, so any colour reads well there."
          : `This replaces the accent colour you chose, ${values.accent}.`,
    });
  }
  choices.push({
    intent: "remove-primary",
    label: "Remove the primary colour override",
    hint: "The theme's own primary colour is used.",
  });
  choices.push(...keep);
  return {
    title: "That primary colour doesn't read well",
    message: `${primary.colour} doesn't read well enough as the primary colour in ${inTheme(values)}: it has ${ratios(primary)}. The primary colour is also used for text, so it needs at least ${String(primary.checks[0]?.minimum ?? 4.5)}:1 against each. Choose what to do. Nothing is saved until you press Save.`,
    choices,
    palettes,
  };
}

/** A panel choice applied to the form's values, or undefined if it doesn't fit. */
export function applyChoice(
  intent: string,
  values: LookValues,
  answer: ThemeContrastOut,
  saved: LookValues,
  picked: string,
): { readonly values: LookValues; readonly status: string } | undefined {
  const primary = answer.primary;
  switch (intent) {
    case "use-shade": {
      const shade = primary?.passing_primary_shade;
      if (shade === null || shade === undefined) return undefined;
      return {
        values: { ...values, primary: shade },
        status: `The primary colour is now ${shade}.`,
      };
    }
    case "use-as-accent":
      if (primary?.may_use_as_accent !== true) return undefined;
      return {
        values: { ...values, primary: "", accent: values.primary },
        status: `${values.primary} is now the accent colour, and the primary colour is the theme's own.`,
      };
    case "remove-primary":
      return {
        values: { ...values, primary: "" },
        status: "The primary colour is now the theme's own.",
      };
    case "keep-old-theme":
      return {
        values: { ...values, theme: saved.theme, palette: saved.palette },
        status: `The theme is ${inTheme(saved)} again.`,
      };
    case "pick-palette": {
      const allowed =
        picked === "" ||
        palettesFor(values.theme).some((palette) => palette.id === picked);
      if (!allowed) return undefined;
      return {
        values: { ...values, palette: picked },
        status:
          picked === ""
            ? "The palette is now the theme's own colours."
            : `The palette is now ${paletteLabel(picked)}.`,
      };
    }
    default:
      return undefined;
  }
}

/**
 * The site file's theme with the form's values: the version's object, with
 * each value that changed set, and each emptied override left out. A value
 * the same as the version's (a colour in another case included) keeps the
 * version's exact text, so saving unchanged gives the same file.
 */
export function themeToSave(site: JsonObject, values: LookValues): JsonObject {
  const before = own<Json>(site, "theme");
  const theme = new Map<string, Json>(
    Object.entries(isRecord(before) ? before : {}),
  );
  const saved = lookOf(site);
  const set = (key: string, field: LookField, optional: boolean) => {
    const value = values[field];
    if (value.toLowerCase() === saved[field].toLowerCase()) return;
    if (optional && value === "") theme.delete(key);
    else theme.set(key, value);
  };
  set("id", "theme", false);
  set("palette", "palette", true);
  set("primary_colour", "primary", true);
  set("accent_colour", "accent", true);
  set("motion", "motion", false);
  return Object.fromEntries(theme);
}

/** The version note for a save of the look: whether anything changed. */
export function lookNote(site: JsonObject, values: LookValues): string {
  const before = own<Json>(site, "theme") ?? {};
  return JSON.stringify(themeToSave(site, values)) === JSON.stringify(before)
    ? "Saved the look"
    : "Changed the look";
}

/** The site file with the form's look in place of the version's. */
export function siteWithLook(site: JsonObject, values: LookValues): JsonObject {
  return { ...site, theme: themeToSave(site, values) };
}
