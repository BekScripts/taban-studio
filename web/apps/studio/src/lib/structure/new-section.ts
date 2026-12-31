/**
 * Adding a section: what it starts as, what the team must give before it can
 * be saved, when a type is offered, and the id it gets.
 *
 * A new section invents nothing. Each **required** field that may be a
 * placeholder starts as one, with a note naming what to write; each required
 * list starts with as few items as it allows, built the same way. Optional
 * fields are left out. Nothing is copied from the business's facts: a
 * `location` section shows them because the renderer draws it from
 * `business`, not because anything is written into it.
 *
 * A required field that can't be a placeholder (a review, a photo, a video)
 * starts empty, and the team fills it in before the section can be saved.
 * These are drawn and read with the content editor's own generated controls.
 */
import type { Draft, DraftObject } from "../site-editor/draft.ts";
import { isRecord, own } from "../site-editor/draft.ts";
import { mediaOptions } from "../site-editor/media.ts";
import type { Json, JsonObject, SchemaNode } from "../site-editor/schema.ts";
import { article, labelForKey, singular } from "../site-editor/words.ts";

import type { SectionType } from "./catalogue.ts";
import { SECTION_TYPES, hasLayout, sectionType } from "./catalogue.ts";

/** The fields every section has, which the structure controls set. */
const STRUCTURE_KEYS: ReadonlySet<string> = new Set([
  "id",
  "type",
  "layout",
  "hidden",
]);

/** A section to add: its type, its layout, and for a video, its source. */
export interface NewSection {
  readonly kind: SectionType;
  readonly layout: string;
  /** The variant of a field that is one of several shapes: a video's file or link. */
  readonly variant: string | undefined;
}

/** The union field of a type, if it has one: a video's `source`. */
function unionField(kind: SectionType) {
  return kind.node.fields.find(
    (spec) => spec.required && spec.node.kind === "union",
  );
}

/** The variants a type's union field may start as, as `file` and `link`. */
export function variantsOf(kind: SectionType): readonly string[] {
  const spec = unionField(kind);
  return spec?.node.kind === "union" ? [...spec.node.variants.keys()] : [];
}

/** A type's name in a sentence: "FAQ", "call to action band". */
export function typeWords(kind: SectionType): string {
  return kind.label.startsWith("FAQ")
    ? kind.label
    : kind.label.charAt(0).toLowerCase() + kind.label.slice(1);
}

function words(key: string): string {
  const label = labelForKey(key);
  return label.startsWith("FAQ")
    ? label
    : label.charAt(0).toLowerCase() + label.slice(1);
}

/** Where in the section a field is, innermost first: "item 1 in group 1". */
type Trail = readonly string[];

function note(kind: SectionType, key: string, trail: Trail): string {
  const where =
    trail.length === 0
      ? `this ${typeWords(kind)} section`
      : `${trail.join(" in ")} in this ${typeWords(kind)} section`;
  return `Write the ${words(key)} for ${where}.`;
}

/** A required value as a new section starts it, or undefined to leave it out. */
function start(
  kind: SectionType,
  node: SchemaNode,
  key: string,
  trail: Trail,
  variant: string | undefined,
): Draft {
  switch (node.kind) {
    case "fillable":
      return { placeholder: true, note: note(kind, key, trail) };
    case "object": {
      const draft: Record<string, Draft> = {};
      for (const spec of node.fields) {
        if (spec.node.kind === "fixed") {
          draft[spec.key] = spec.node.value as Draft;
        } else if (spec.required) {
          draft[spec.key] = start(kind, spec.node, spec.key, trail, variant);
        }
      }
      return draft;
    }
    case "list":
      return Array.from({ length: node.minItems }, (_, index) => ({
        from: null,
        value: start(
          kind,
          node.item,
          key,
          [`${singular(words(key))} ${String(index + 1)}`, ...trail],
          variant,
        ),
      }));
    case "union": {
      const chosen =
        variant === undefined ? undefined : node.variants.get(variant);
      if (chosen === undefined) throw new Error(`choose a ${key} first`);
      return start(kind, chosen, key, trail, variant);
    }
    case "nullable":
      return null;
    case "fixed":
      return node.value as Draft;
    case "boolean":
      return false;
    default:
      return "";
  }
}

/**
 * The draft a new section starts as: its type and layout, a placeholder for
 * each required field that may be one, and empty values for the rest of
 * what is required. Its id is given when it is saved (`newSectionId`).
 */
export function startSection(section: NewSection): DraftObject {
  const { kind } = section;
  const draft: Record<string, Draft> = {};
  for (const spec of kind.node.fields) {
    if (spec.key === "layout") draft.layout = section.layout;
    else if (spec.node.kind === "fixed")
      draft[spec.key] = spec.node.value as Draft;
    else if (spec.required && !STRUCTURE_KEYS.has(spec.key)) {
      draft[spec.key] = start(kind, spec.node, spec.key, [], section.variant);
    }
  }
  return draft;
}

/** Whether a draft holds an empty value the team must fill in. */
function hasGap(value: Draft | undefined): boolean {
  if (value === "") return true;
  if (Array.isArray(value)) {
    return (value as readonly { readonly value: Draft }[]).some((entry) =>
      hasGap(entry.value),
    );
  }
  if (isRecord(value)) {
    return Object.hasOwn(value, "placeholder")
      ? false
      : Object.values(value).some((entry) => hasGap(entry));
  }
  return false;
}

/**
 * The fields of a new section the team must give before it can be saved:
 * the required ones that started empty because they can't be placeholders.
 */
export function needsInput(section: NewSection): readonly string[] {
  const draft = startSection(section);
  return section.kind.node.fields
    .filter(
      (spec) => !STRUCTURE_KEYS.has(spec.key) && hasGap(own(draft, spec.key)),
    )
    .map((spec) => spec.key);
}

/** One way to add a section, as the add form offers it. */
export interface AddOption {
  /** Posted as `type:layout`, or `type:layout:variant` for a video. */
  readonly value: string;
  readonly label: string;
}

/** A section type in the add form: its layouts, or why it isn't offered. */
export interface AddGroup {
  readonly type: string;
  readonly label: string;
  readonly options: readonly AddOption[];
  /** Why it isn't offered now; undefined when it is. */
  readonly unavailable: string | undefined;
  /** What to know before adding one. */
  readonly hint: string | undefined;
}

function business(site: JsonObject): JsonObject {
  const value = own<Json>(site, "business");
  return isRecord(value) ? value : {};
}

function isSet(value: Json | undefined): boolean {
  return value !== undefined && value !== null && value !== "";
}

/**
 * What a type needs from the site before it can be added, or undefined.
 * Python checks every rule again on save; this only keeps the form from
 * offering what can't be saved.
 */
function unavailable(type: string, site: JsonObject): string | undefined {
  const media = mediaOptions(site);
  const images = media.filter((option) => option.kind === "image").length;
  switch (type) {
    case "location":
      // A business that only travels shows no address (D25).
      return own(business(site), "serves") === "on_site"
        ? "The business goes to its customers, so the site shows no address or map."
        : undefined;
    case "booking":
      return isSet(own(business(site), "booking_url"))
        ? undefined
        : "Add the booking link in Business first.";
    case "gallery":
      return media.length > 0 ? undefined : "Add photos or videos first.";
    case "video":
      return media.length > 0
        ? undefined
        : "Add a video, or a photo to show before a linked video plays, first.";
    case "before_after":
      return images >= 2 ? undefined : "Add at least two photos first.";
    default:
      return undefined;
  }
}

const HINTS: Readonly<Record<string, string>> = {
  reviews:
    "Needs a real review to start: the reviewer's name, their words exactly as published, and where it was published.",
  team: "Add people only as the business names them.",
};

/** The variants of a type the site has media for: a video's file needs a video. */
function offeredVariants(kind: SectionType, site: JsonObject): string[] {
  const media = mediaOptions(site);
  return variantsOf(kind).filter((variant) =>
    kind.type === "video" && variant === "file"
      ? media.some((option) => option.kind === "video")
      : kind.type === "video" && variant === "link"
        ? media.some((option) => option.kind === "image")
        : true,
  );
}

const VARIANT_WORDS: Readonly<Record<string, string>> = {
  file: "a video file",
  link: "a video link",
};

/** Every section type, with what can be added of it. */
export function addGroups(site: JsonObject): AddGroup[] {
  return [...SECTION_TYPES.values()].map((kind) => {
    const why = unavailable(kind.type, site);
    const variants = offeredVariants(kind, site);
    const options =
      why !== undefined
        ? []
        : kind.layouts.flatMap((layout): AddOption[] =>
            variantsOf(kind).length === 0
              ? [
                  {
                    value: `${kind.type}:${layout.id}`,
                    label: `${kind.label}: ${layout.label.toLowerCase()}`,
                  },
                ]
              : variants.map((variant) => ({
                  value: `${kind.type}:${layout.id}:${variant}`,
                  label: `${kind.label}: ${layout.label.toLowerCase()}, from ${VARIANT_WORDS[variant] ?? variant}`,
                })),
          );
    return {
      type: kind.type,
      label: kind.label,
      options,
      unavailable: why,
      hint: HINTS[kind.type],
    };
  });
}

/** A posted add choice, if the site offers it. */
export function readAddChoice(
  site: JsonObject,
  value: string,
): NewSection | undefined {
  const offered = addGroups(site).some((group) =>
    group.options.some((option) => option.value === value),
  );
  if (!offered) return undefined;
  const [type = "", layout = "", variant] = value.split(":");
  const kind = sectionType(type);
  if (kind === undefined || !hasLayout(kind, layout)) return undefined;
  return { kind, layout, variant };
}

/** A new section's name in a sentence: "a FAQ section", "an about section". */
export function aSection(kind: SectionType): string {
  const name = typeWords(kind);
  return `${article(name)} ${name} section`;
}

/**
 * Ids the page draws itself, which a section's id must not repeat, since a
 * section's id is its anchor on the page.
 */
export const RESERVED_IDS: ReadonlySet<string> = new Set(["main"]);

/**
 * A new section's id: its type with `-` for `_`, or that with `-2`, `-3`…,
 * whichever is first not used by any section of the site, hidden ones and
 * other new ones included. Once saved it never changes.
 */
export function newSectionId(type: string, used: ReadonlySet<string>): string {
  const base = type.replaceAll("_", "-");
  if (!used.has(base) && !RESERVED_IDS.has(base)) return base;
  for (let count = 2; ; count += 1) {
    const candidate = `${base}-${String(count)}`;
    if (!used.has(candidate)) return candidate;
  }
}
