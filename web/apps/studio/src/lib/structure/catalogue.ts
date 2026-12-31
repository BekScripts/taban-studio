/**
 * What the structure controls offer: the themes, the palettes made for each,
 * the motion settings, the main button's actions, and each section type with
 * its layouts. All of it comes from `@taban/site-types`, which `make
 * contracts` writes from Python, so nothing here is a second copy of a rule.
 */
import { palettes, themes } from "@taban/site-types";

import type {
  ChoiceNode,
  ObjectNode,
  SchemaNode,
  UnionNode,
} from "../site-editor/schema.ts";
import { SITE_SCHEMA } from "../site-editor/state.ts";
import { labelForTitle, labelForValue } from "../site-editor/words.ts";

/** A choice with what the team calls it. */
export interface Named {
  readonly id: string;
  readonly label: string;
}

/** Every theme, in the catalogue's order. */
export const THEMES: readonly Named[] = Object.keys(themes)
  .sort()
  .map((id) => ({ id, label: labelForValue(id) }));

const THEME_IDS: ReadonlySet<string> = new Set(THEMES.map((theme) => theme.id));

/** Whether a posted value is a theme in the catalogue. */
export function isTheme(value: string): boolean {
  return THEME_IDS.has(value);
}

/** A palette: its id, and its name with its mood, as "Harbour (calm)". */
const PALETTES: ReadonlyMap<string, Named & { readonly themes: string[] }> =
  new Map(
    Object.entries(palettes).map(([id, palette]) => [
      id,
      {
        id,
        label: `${labelForValue(id)} (${palette.mood})`,
        themes: Object.keys(palette.themes),
      },
    ]),
  );

/** Whether a posted value is a palette in the catalogue. */
export function isPalette(value: string): boolean {
  return PALETTES.has(value);
}

/** A palette's name, as "Harbour (calm)", or the id if it isn't one. */
export function paletteLabel(id: string): string {
  return PALETTES.get(id)?.label ?? id;
}

/** The palettes made for a theme, in the catalogue's order. */
export function palettesFor(theme: string): Named[] {
  return [...PALETTES.values()]
    .filter((palette) => palette.themes.includes(theme))
    .map(({ id, label }) => ({ id, label }));
}

/** The motion settings, with what each does (the site file's description). */
export const MOTIONS: readonly (Named & { readonly hint: string })[] = [
  { id: "none", label: "None", hint: "Nothing moves." },
  {
    id: "subtle",
    label: "Subtle",
    hint: "Blocks and cards fade up a little as they come into view.",
  },
  {
    id: "lively",
    label: "Lively",
    hint: "Further, with a stagger across cards and a slow parallax on a cover hero's picture.",
  },
];

/** Whether a posted value is a motion setting. */
export function isMotion(value: string): boolean {
  return MOTIONS.some((motion) => motion.id === value);
}

/** The main button's actions, in the site file's order. */
export const ACTIONS: readonly Named[] = [
  { id: "call", label: "Call" },
  { id: "quote", label: "Get a quote" },
  { id: "booking", label: "Book online" },
  { id: "order", label: "Order online" },
];

/** A section type: its schema node, its name, and its layouts. */
export interface SectionType {
  /** As in the site file: `cta_band`. */
  readonly type: string;
  /** As "Call to action band". */
  readonly label: string;
  readonly node: ObjectNode;
  readonly layouts: readonly Named[];
  /** What the layouts mean, from the schema. */
  readonly layoutHint: string | undefined;
}

function field(node: ObjectNode, key: string): SchemaNode | undefined {
  return node.fields.find((spec) => spec.key === key)?.node;
}

function sectionsUnion(): UnionNode {
  const pages = field(SITE_SCHEMA.root, "pages");
  const page = pages?.kind === "list" ? pages.item : undefined;
  const sections =
    page?.kind === "object" ? field(page, "sections") : undefined;
  const union = sections?.kind === "list" ? sections.item : undefined;
  if (union?.kind !== "union")
    throw new Error("pages[*].sections isn't a union");
  return union;
}

/** A section's type name without the word "section": "FAQ", "Hero". */
function typeLabel(node: ObjectNode, type: string): string {
  return labelForTitle(node.title ?? type).replace(/ section$/, "");
}

/** Every section type, in the schema's order. */
export const SECTION_TYPES: ReadonlyMap<string, SectionType> = new Map(
  [...sectionsUnion().variants].map(([type, node]) => {
    const layout = field(node, "layout") as ChoiceNode | undefined;
    const spec = node.fields.find((entry) => entry.key === "layout");
    return [
      type,
      {
        type,
        label: typeLabel(node, type),
        node,
        layouts: (layout?.options ?? []).map((option) => ({
          id: String(option),
          label: labelForValue(option),
        })),
        layoutHint: spec?.description,
      },
    ];
  }),
);

/** A section type by the name posted, looked up in a map. */
export function sectionType(type: string): SectionType | undefined {
  return SECTION_TYPES.get(type);
}

/** Whether a layout is one of a type's. */
export function hasLayout(kind: SectionType, layout: string): boolean {
  return kind.layouts.some((option) => option.id === layout);
}
