/**
 * What the content editor edits, and what it leaves alone.
 *
 * The editor works on one **part** of a site at a time: the business, one
 * page, or the photos and videos. Everything in a part is a field, except the
 * **structure** declared below, which other tasks own and this form never
 * posts. Fields that aren't posted keep the version's value, so structure
 * can't change here.
 */
import type {
  CompiledSchema,
  Json,
  JsonObject,
  ObjectNode,
  SchemaNode,
} from "./schema.ts";
import { item, within } from "./paths.ts";

/** One part of a site, edited and saved on its own. */
export interface Part {
  /** Its key in the page's address: `business`, `media` or `page:<slug>`. */
  readonly key: string;
  /** What the team calls it. */
  readonly label: string;
  /** Where it is in the site file. */
  readonly path: string;
  readonly node: SchemaNode;
}

/** A path, or a pattern of paths with `[*]` for any position, and why. */
interface Rule {
  readonly pattern: string;
  readonly reason: string;
}

const THEME =
  "The theme and the main button are switched in the Look and Main button parts (#36).";
const SECTIONS =
  "Sections are added, removed, ordered, hidden and laid out in each page's Sections part (#36).";
const MEDIA =
  "A photo or video's file, size and poster are set when it is uploaded (#34).";

/**
 * Structure: never a field here. Each rule covers the path and everything
 * inside it.
 */
export const STRUCTURE: readonly Rule[] = [
  { pattern: "schema_version", reason: "The format's version, set by Python." },
  { pattern: "theme", reason: THEME },
  { pattern: "primary_action", reason: THEME },
  {
    pattern: "pages[*].slug",
    reason:
      "A page's address. Changing it changes links, so it is a task of its own.",
  },
  { pattern: "pages[*].sections[*].id", reason: SECTIONS },
  { pattern: "pages[*].sections[*].type", reason: SECTIONS },
  { pattern: "pages[*].sections[*].layout", reason: SECTIONS },
  { pattern: "pages[*].sections[*].hidden", reason: SECTIONS },
  { pattern: "media[*].id", reason: MEDIA },
  { pattern: "media[*].kind", reason: MEDIA },
  { pattern: "media[*].storage_key", reason: MEDIA },
  { pattern: "media[*].width", reason: MEDIA },
  { pattern: "media[*].height", reason: MEDIA },
  { pattern: "media[*].poster_id", reason: MEDIA },
  { pattern: "media[*].captions", reason: MEDIA },
];

/**
 * Lists whose length and order are structure: their items' content is
 * edited, but nothing is added, removed or moved here.
 */
export const FIXED_LISTS: readonly Rule[] = [
  { pattern: "pages", reason: SECTIONS },
  { pattern: "pages[*].sections", reason: SECTIONS },
  { pattern: "media", reason: MEDIA },
];

/**
 * Models whose items can't be changed once saved, only removed, moved or
 * added. A review is someone's own words, copied as published (D12, ADR
 * 0007): a mistake is corrected by removing it and adding it again from the
 * source.
 */
export const READ_ONLY_ONCE_SAVED: ReadonlySet<string> = new Set(["Review"]);

/** A field shown only while another field allows it. */
export interface Condition {
  readonly path: string;
  /** The field that decides, and the value that hides it. */
  readonly when: { readonly path: string; readonly equals: Json };
  /** Shown in place of the field, saying why it isn't there. */
  readonly note: string;
}

/**
 * A business that only travels to its customers shows no address (D25), so
 * the editor doesn't offer one. An address already saved is kept as it is.
 * It is offered again once the business serves customers where it is, in the
 * version or as chosen in this form, so changing that comes first.
 */
export const CONDITIONS: readonly Condition[] = [
  {
    path: "business.address",
    when: { path: "business.serves", equals: "on_site" },
    note: "No address: the business goes to its customers, so the site shows none. To add one, first change where it meets customers to include its own place, and save.",
  },
];

/** A rule's pattern as a regular expression: `tail` says what may follow. */
function toRegExp(pattern: string, tail: string): RegExp {
  const escaped = pattern
    .replaceAll(/[.^$+?()|{}\\]/g, "\\$&")
    .replaceAll("[*]", "\\[[0-9]+\\]");
  return new RegExp(`^${escaped}${tail}`);
}

const STRUCTURE_PATTERNS = STRUCTURE.map((rule) =>
  toRegExp(rule.pattern, "(?=$|[.[])"),
);
const FIXED_PATTERNS = FIXED_LISTS.map((rule) => toRegExp(rule.pattern, "$"));

/** Whether a path is structure, or inside it. */
export function isStructure(path: string): boolean {
  return STRUCTURE_PATTERNS.some((pattern) => pattern.test(path));
}

/** Whether a path is a list whose length and order are structure. */
export function isFixedList(path: string): boolean {
  return FIXED_PATTERNS.some((pattern) => pattern.test(path));
}

/** The condition on a path, if it has one. */
export function conditionOn(path: string): Condition | undefined {
  return CONDITIONS.find((condition) => condition.path === path);
}

function field(node: ObjectNode, key: string): SchemaNode {
  const found = node.fields.find((spec) => spec.key === key)?.node;
  if (found === undefined) throw new Error(`the site file has no ${key}`);
  return found;
}

function isObject(value: Json | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The parts of a site: the business, each page in order, then the photos and
 * videos.
 */
export function partsOf(schema: CompiledSchema, site: JsonObject): Part[] {
  const pages = field(schema.root, "pages");
  const pageNode = pages.kind === "list" ? pages.item : pages;
  const list = Array.isArray(site.pages) ? (site.pages as readonly Json[]) : [];
  return [
    {
      key: "business",
      label: "Business",
      path: "business",
      node: field(schema.root, "business"),
    },
    ...list.map((page, index): Part => {
      const slug =
        isObject(page) && typeof page.slug === "string" ? page.slug : "";
      const label =
        isObject(page) && typeof page.nav_label === "string"
          ? page.nav_label
          : `Page ${String(index + 1)}`;
      return {
        key: `page:${slug}`,
        label,
        path: item("pages", index),
        node: pageNode,
      };
    }),
    {
      key: "media",
      label: "Photos and videos",
      path: "media",
      node: field(schema.root, "media"),
    },
  ];
}

/** A part by its key, looked up in a map, so no key finds anything else. */
export function findPart(
  parts: readonly Part[],
  key: string,
): Part | undefined {
  return new Map(parts.map((part) => [part.key, part])).get(key);
}

/** Whether a path belongs to a part. */
export function inPart(part: Part, path: string): boolean {
  return within(path, part.path);
}
