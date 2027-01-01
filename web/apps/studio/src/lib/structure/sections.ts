/**
 * A page's section list: the layout, order and visibility of its sections,
 * and adding and removing them. Drafted like the content editor's lists:
 * every move, add and remove changes the form only, and one Save writes one
 * version.
 *
 * The post carries only the list's shape: how many rows, where each came
 * from in the version (`~from`, or `new` with its `~type`), and each row's
 * layout and visibility. A saved section's content is always copied from the
 * version by its `from`, never read from the post. A new section's content is
 * rebuilt from its type and layout each time (`startSection`), and only the
 * fields the team must give (a review, a photo) are read, through the content
 * editor's own reader. Anything that doesn't fit is a tampered form.
 */
import { readText } from "../forms.ts";
import type { Draft, DraftObject, Intent } from "../site-editor/draft.ts";
import {
  applyIntent,
  fromDraft,
  isPlaceholder,
  isRecord,
  own,
  parseIntent,
} from "../site-editor/draft.ts";
import { isFixedList } from "../site-editor/parts.ts";
import type { Part } from "../site-editor/parts.ts";
import { companion, item, segments } from "../site-editor/paths.ts";
import { readPart } from "../site-editor/read.ts";
import type { Json, JsonObject, ObjectNode } from "../site-editor/schema.ts";
import { LIST_CAP } from "../site-editor/schema.ts";

import { actionOf } from "./action.ts";
import type { SectionType } from "./catalogue.ts";
import { hasLayout, sectionType } from "./catalogue.ts";
import type { NewSection } from "./new-section.ts";
import {
  aSection,
  needsInput,
  newSectionId,
  readAddChoice,
  startSection,
  typeWords,
  variantsOf,
} from "./new-section.ts";

/** One section of the page, as the form holds it. */
export interface Row {
  /** Its position in the version's list, or null for a section added here. */
  readonly from: number | null;
  readonly type: string;
  readonly layout: string;
  readonly hidden: boolean;
  /** A new video's source: `file` or `link`. */
  readonly variant: string | undefined;
  /** A new section's content; null for a saved one, whose content is the version's. */
  readonly content: DraftObject | null;
}

/** The page whose sections are edited. */
export interface PageRef {
  readonly index: number;
  readonly slug: string;
}

/** The names a page's list is posted under. */
export function listPath(page: PageRef): string {
  return `pages[${String(page.index)}].sections`;
}

/** The new-section form's fields. */
export const ADD_NAME = "new_section";
export const ADD_AT_NAME = "new_section_at";

/** The add form's choices, as posted: a section, and the place it goes. */
export interface Addition {
  readonly section: string;
  readonly at: string;
}

/** Reads the add form's choices. Only ones the form offers are ever used. */
export function readAddition(form: FormData): Addition {
  return {
    section: readText(form, ADD_NAME, 80).value,
    at: readText(form, ADD_AT_NAME, 8).value,
  };
}

/** What the team is told when hiding or removing the last quote form. */
export const QUOTE_MESSAGE =
  "The main button asks for a quote. Change the main button first, then remove or hide this form.";

function pageOf(site: JsonObject, page: PageRef): JsonObject {
  const pages = own<Json>(site, "pages");
  const value = Array.isArray(pages)
    ? (pages as readonly Json[])[page.index]
    : undefined;
  return isRecord(value) ? value : {};
}

/** The page's sections as the version holds them. */
export function savedSections(
  site: JsonObject,
  page: PageRef,
): readonly JsonObject[] {
  const sections = own<Json>(pageOf(site, page), "sections");
  return Array.isArray(sections)
    ? (sections as readonly Json[]).filter(isRecord)
    : [];
}

function text(value: Json | undefined): string {
  return typeof value === "string" ? value : "";
}

/** The page's sections as rows, as the version holds them. */
export function openRows(site: JsonObject, page: PageRef): Row[] {
  return savedSections(site, page).map((section, index) => ({
    from: index,
    type: text(own(section, "type")),
    layout: text(own(section, "layout")),
    hidden: own(section, "hidden") === true,
    variant: undefined,
    content: null,
  }));
}

/** A new section's type, layout and source, as a row holds them. */
export function newSectionOf(row: Row): NewSection | undefined {
  const kind = sectionType(row.type);
  return kind === undefined
    ? undefined
    : { kind, layout: row.layout, variant: row.variant };
}

/** A new row, as the add form makes it. */
export function newRow(section: NewSection): Row {
  return {
    from: null,
    type: section.kind.type,
    layout: section.layout,
    hidden: false,
    variant: section.variant,
    content: startSection(section),
  };
}

/** The part of a new row that the team fills in: its needed fields only. */
export function needsPart(row: Row, path: string): Part | undefined {
  const section = newSectionOf(row);
  if (section === undefined) return undefined;
  const keys = new Set(needsInput(section));
  if (keys.size === 0) return undefined;
  const node: ObjectNode = {
    kind: "object",
    title: section.kind.node.title,
    fields: section.kind.node.fields.filter((spec) => keys.has(spec.key)),
  };
  return {
    key: path,
    label: `New ${aSection(section.kind).replace(/^an? /, "")}`,
    path,
    node,
  };
}

/** The site file with the page's sections replaced. */
export function withSections(
  site: JsonObject,
  page: PageRef,
  sections: readonly Json[],
): JsonObject {
  const pages = own<Json>(site, "pages");
  if (!Array.isArray(pages)) throw new Error("the site file has no pages");
  return {
    ...site,
    pages: (pages as readonly Json[]).map((entry, index) =>
      index === page.index && isRecord(entry) ? { ...entry, sections } : entry,
    ),
  };
}

/**
 * The site as the content editor's reader sees a new row: the row's own
 * section, with its needed lists empty, at the row's place. So every item
 * the post holds for it is new, and read in full.
 */
function siteForNewRow(
  site: JsonObject,
  page: PageRef,
  index: number,
  row: Row,
  part: Part,
): JsonObject {
  const saved = savedSections(site, page);
  const start = row.content ?? {};
  const section: Record<string, Json> = {};
  for (const [key, value] of Object.entries(start)) {
    const spec = (part.node as ObjectNode).fields.find(
      (field) => field.key === key,
    );
    if (spec === undefined) {
      section[key] = value as Json;
      continue;
    }
    // A list starts empty, and a one-of-several keeps only its variant.
    if (spec.node.kind === "list") section[key] = [];
    else if (spec.node.kind === "union" && isRecord(value))
      section[key] = Object.fromEntries(
        Object.entries(value).filter(([, entry]) => entry !== ""),
      );
    else section[key] = value as Json;
  }
  const length = Math.max(saved.length, index + 1);
  return withSections(
    site,
    page,
    Array.from({ length }, (_, position) =>
      position === index ? section : (saved[position] ?? {}),
    ),
  );
}

/** What a post said about the list, and what is wrong, by path. */
export interface ReadRows {
  readonly rows: readonly Row[];
  readonly errors: ReadonlyMap<string, string>;
}

/** A list position posted in a hidden field, if it is one. */
function position(raw: FormDataEntryValue | null): number | undefined {
  return typeof raw === "string" && /^[0-9]{1,4}$/.test(raw)
    ? Number(raw)
    : undefined;
}

/**
 * Reads the page's list from a post, on top of the version it was opened
 * from. Undefined if the post doesn't fit the form: only a tampered one.
 */
export function readRows(
  site: JsonObject,
  page: PageRef,
  form: FormData,
): ReadRows | undefined {
  const list = listPath(page);
  const saved = savedSections(site, page);
  const count = position(form.get(companion(list, "count")));
  if (count === undefined || count > LIST_CAP) return undefined;
  const used = new Set<number>();
  const rows: Row[] = [];
  const errors = new Map<string, string>();
  for (let index = 0; index < count; index += 1) {
    const path = item(list, index);
    const origin = form.get(companion(path, "from"));
    let row: Row;
    if (origin === "new") {
      const kind = sectionType(
        readText(form, companion(path, "type"), 40).value,
      );
      if (kind === undefined) return undefined;
      const variants = variantsOf(kind);
      const variant =
        variants.length === 0
          ? undefined
          : readText(form, companion(path, "variant"), 20).value;
      if (variant !== undefined && !variants.includes(variant))
        return undefined;
      row = {
        from: null,
        type: kind.type,
        layout: kind.layouts[0]?.id ?? "",
        hidden: false,
        variant,
        content: null,
      };
    } else {
      const from = position(origin);
      if (from === undefined || from >= saved.length || used.has(from))
        return undefined;
      used.add(from);
      const opened = openRows(site, page)[from];
      if (opened === undefined) return undefined;
      row = opened;
    }
    const kind = sectionType(row.type);
    if (kind === undefined) return undefined;
    const layout = readLayout(form, path, kind, row.layout, errors);
    const hiddenName = `${path}.hidden`;
    const hidden =
      typeof form.get(companion(hiddenName, "shown")) === "string"
        ? form.get(hiddenName) === "on"
        : row.hidden;
    row = { ...row, layout, hidden };
    if (row.from === null) {
      row = {
        ...row,
        content: readNewContent(site, page, index, row, form, errors),
      };
    }
    rows.push(row);
  }
  return { rows, errors };
}

function readLayout(
  form: FormData,
  path: string,
  kind: SectionType,
  current: string,
  errors: Map<string, string>,
): string {
  const name = `${path}.layout`;
  const raw = form.get(name);
  if (raw === null) return current;
  const layout = readText(form, name, 40).value;
  if (hasLayout(kind, layout)) return layout;
  errors.set(name, "Choose one of the layouts.");
  return current;
}

/** A new row's content: its start, with the fields the team gives read in. */
function readNewContent(
  site: JsonObject,
  page: PageRef,
  index: number,
  row: Row,
  form: FormData,
  errors: Map<string, string>,
): DraftObject {
  const section = newSectionOf(row);
  if (section === undefined) return {};
  const start = startSection(section);
  const path = item(listPath(page), index);
  const part = needsPart(row, path);
  if (part === undefined) return start;
  const read = readPart(
    part,
    siteForNewRow(site, page, index, { ...row, content: start }, part),
    form,
  );
  for (const [where, message] of read.errors) errors.set(where, message);
  return isRecord(read.draft) ? { ...start, ...read.draft } : start;
}

/** What a post to the list asks for. */
export type ListIntent =
  | { readonly kind: "save" }
  | { readonly kind: "overwrite" }
  | { readonly kind: "add-section" }
  | { readonly kind: "keep" }
  | {
      readonly kind: "up" | "down" | "remove" | "remove-confirmed";
      readonly index: number;
    }
  | {
      /** An add, remove or move inside a new section's needed fields. */
      readonly kind: "inner";
      readonly index: number;
      readonly intent: Exclude<Intent, { kind: "save" | "overwrite" }>;
    };

/** Reads the button pressed. Undefined if it isn't one this form draws. */
export function readListIntent(
  value: string,
  page: PageRef,
  rows: number,
): ListIntent | undefined {
  if (value === "" || value === "save") return { kind: "save" };
  if (value === "overwrite") return { kind: "overwrite" };
  if (value === "add-section") return { kind: "add-section" };
  if (value === "keep") return { kind: "keep" };
  const colon = value.indexOf(":");
  if (colon < 0) return undefined;
  const verb = value.slice(0, colon);
  const path = value.slice(colon + 1);
  const steps = segments(path);
  const base = segments(listPath(page));
  if (steps === undefined || base === undefined) return undefined;
  const head = steps.slice(0, base.length);
  if (head.join("/") !== base.join("/")) return undefined;
  const index = steps[base.length];
  if (typeof index !== "number" || index >= rows) return undefined;
  if (steps.length === base.length + 1) {
    if (
      verb === "up" ||
      verb === "down" ||
      verb === "remove" ||
      verb === "remove-confirmed"
    ) {
      return { kind: verb, index };
    }
    return undefined;
  }
  const inner = parseIntent(value);
  if (
    inner === undefined ||
    inner.kind === "save" ||
    inner.kind === "overwrite"
  ) {
    return undefined;
  }
  return { kind: "inner", index, intent: inner };
}

/** The list after a change, or an error to show, or undefined if it doesn't fit. */
export type Change =
  | {
      readonly rows: readonly Row[];
      readonly status: string;
      /** The row whose removal waits for a second press. */
      readonly confirm?: number;
      readonly focus?: number;
    }
  | { readonly error: { readonly path: string; readonly message: string } };

/** Whether the site, with these rows on the page, still shows a quote form. */
function showsQuoteForm(
  site: JsonObject,
  page: PageRef,
  rows: readonly Row[],
): boolean {
  const pages = own<Json>(site, "pages");
  const others = Array.isArray(pages)
    ? (pages as readonly Json[]).filter((_, index) => index !== page.index)
    : [];
  const elsewhere = others.some((entry) => {
    const sections = isRecord(entry) ? own<Json>(entry, "sections") : undefined;
    return (
      Array.isArray(sections) &&
      (sections as readonly Json[]).some(
        (section) =>
          isRecord(section) &&
          own(section, "type") === "quote_form" &&
          own(section, "hidden") !== true,
      )
    );
  });
  return (
    elsewhere || rows.some((row) => row.type === "quote_form" && !row.hidden)
  );
}

/**
 * The rule the team app keeps for the main button: while the saved version's
 * main button asks for a quote, the site keeps a quote form that is shown.
 * The site file has no such rule (an older version without one stays
 * readable, and isn't publishable: its quote link goes nowhere).
 */
export function quoteFormNeeded(
  site: JsonObject,
  page: PageRef,
  rows: readonly Row[],
): boolean {
  return actionOf(site) === "quote" && !showsQuoteForm(site, page, rows);
}

function sectionWords(row: Row): string {
  const kind = sectionType(row.type);
  return kind === undefined ? "section" : `${typeWords(kind)} section`;
}

/** Applies a button other than save to the list. */
export function changeRows(
  site: JsonObject,
  page: PageRef,
  rows: readonly Row[],
  intent: Exclude<ListIntent, { kind: "save" | "overwrite" }>,
  form: FormData,
): Change | undefined {
  const later = " Nothing is saved until you press Save.";
  switch (intent.kind) {
    case "up":
    case "down": {
      const other = intent.kind === "up" ? intent.index - 1 : intent.index + 1;
      const here = rows[intent.index];
      const there = rows[other];
      if (here === undefined || there === undefined) return undefined;
      return {
        rows: rows.map((row, index) =>
          index === intent.index ? there : index === other ? here : row,
        ),
        status: `Moved the ${sectionWords(here)} ${intent.kind}.${later}`,
        focus: other,
      };
    }
    case "remove": {
      const row = rows[intent.index];
      if (row === undefined) return undefined;
      return {
        rows,
        status: `Remove the ${sectionWords(row)}? Press "Yes, remove it" to confirm.`,
        confirm: intent.index,
      };
    }
    case "remove-confirmed": {
      const row = rows[intent.index];
      if (row === undefined) return undefined;
      const path = item(listPath(page), intent.index);
      if (rows.length <= 1) {
        return {
          error: {
            path,
            message:
              "A page needs at least one section. Add another before removing this one.",
          },
        };
      }
      const rest = rows.filter((_, index) => index !== intent.index);
      if (quoteFormNeeded(site, page, rest)) {
        return { error: { path, message: QUOTE_MESSAGE } };
      }
      return {
        rows: rest,
        status: `Removed the ${sectionWords(row)}.${later}`,
      };
    }
    case "keep":
      return { rows, status: "Kept it. Nothing has changed." };
    case "add-section": {
      const chosen = readAddition(form);
      const section = readAddChoice(site, chosen.section);
      if (section === undefined) {
        return {
          error: { path: ADD_NAME, message: "Choose a section to add." },
        };
      }
      const raw = chosen.at;
      const at = raw === "" ? rows.length : position(raw);
      if (at === undefined || at > rows.length || rows.length >= LIST_CAP)
        return undefined;
      return {
        rows: [...rows.slice(0, at), newRow(section), ...rows.slice(at)],
        status: `Added ${aSection(section.kind)}.${later}`,
        focus: at,
      };
    }
    case "inner": {
      const row = rows[intent.index];
      const path = item(listPath(page), intent.index);
      const part = row === undefined ? undefined : needsPart(row, path);
      if (row === undefined || part === undefined || row.content === null)
        return undefined;
      const changed = applyIntent(
        part.node,
        path,
        row.content,
        intent.intent,
        isFixedList,
      );
      if (!isRecord(changed)) return undefined;
      return {
        rows: rows.map((entry, index) =>
          index === intent.index
            ? { ...entry, content: { ...entry.content, ...changed } }
            : entry,
        ),
        status: `Changed the new ${sectionWords(row)}.${later}`,
        focus: intent.index,
      };
    }
  }
}

/**
 * The errors the team app finds itself before saving: a quote form hidden or
 * removed while the main button asks for a quote.
 */
export function checkRows(
  site: JsonObject,
  page: PageRef,
  rows: readonly Row[],
): Map<string, string> {
  const errors = new Map<string, string>();
  if (!quoteFormNeeded(site, page, rows)) return errors;
  rows.forEach((row, index) => {
    if (row.type === "quote_form" && row.hidden) {
      errors.set(`${item(listPath(page), index)}.hidden`, QUOTE_MESSAGE);
    }
  });
  if (errors.size === 0) errors.set(listPath(page), QUOTE_MESSAGE);
  return errors;
}

/** Every section id in the site, but the page's own. */
function idsElsewhere(site: JsonObject, page: PageRef): Set<string> {
  const ids = new Set<string>();
  const pages = own<Json>(site, "pages");
  if (!Array.isArray(pages)) return ids;
  (pages as readonly Json[]).forEach((entry, index) => {
    if (index === page.index || !isRecord(entry)) return;
    const sections = own<Json>(entry, "sections");
    if (!Array.isArray(sections)) return;
    for (const section of sections as readonly Json[]) {
      const id = isRecord(section) ? own(section, "id") : undefined;
      if (typeof id === "string") ids.add(id);
    }
  });
  return ids;
}

/**
 * The page's sections to save. A saved section is the version's, with its
 * layout and visibility as chosen; one unchanged is the version's exactly. A
 * new section gets its id here: see `newSectionId`.
 */
export function sectionsToSave(
  site: JsonObject,
  page: PageRef,
  rows: readonly Row[],
): Json[] {
  const saved = savedSections(site, page);
  const used = idsElsewhere(site, page);
  for (const row of rows) {
    const id = row.from === null ? undefined : own(saved[row.from] ?? {}, "id");
    if (typeof id === "string") used.add(id);
  }
  return rows.map((row): Json => {
    if (row.from !== null) {
      const before = saved[row.from] ?? {};
      const section: Record<string, Json> = { ...before };
      if (text(own(before, "layout")) !== row.layout)
        section.layout = row.layout;
      if ((own(before, "hidden") === true) !== row.hidden) {
        if (row.hidden) section.hidden = true;
        else delete section.hidden;
      }
      return section;
    }
    const kind = sectionType(row.type);
    if (kind === undefined) throw new Error("a new row has no type");
    const id = newSectionId(row.type, used);
    used.add(id);
    const draft: Record<string, Draft> = {
      ...(row.content ?? {}),
      id,
      type: row.type,
      layout: row.layout,
    };
    if (row.hidden) draft.hidden = true;
    return fromDraft(kind.node, draft);
  });
}

/** Where a page is, as a version note says it: `/` for the home page. */
export function pageWhere(page: PageRef): string {
  return page.slug === "" ? "/" : `/${page.slug}`;
}

/**
 * The version note for a save: what changed, naming section types and the
 * page's address only, never anything written in the site.
 */
export function sectionsNote(
  site: JsonObject,
  page: PageRef,
  rows: readonly Row[],
): string {
  const saved = openRows(site, page);
  const where = pageWhere(page);
  const added = rows.filter((row) => row.from === null);
  const kept = rows.filter((row) => row.from !== null);
  const keptFrom = new Set(kept.map((row) => row.from));
  const removed = saved.filter((row) => !keptFrom.has(row.from));
  const order = kept.map((row) => row.from ?? 0);
  const reordered = order.some(
    (from, index) => index > 0 && from < (order[index - 1] ?? 0),
  );
  const relaid = kept.filter(
    (row) => row.layout !== saved[row.from ?? 0]?.layout,
  ).length;
  const hid = kept.filter(
    (row) => row.hidden && !(saved[row.from ?? 0]?.hidden ?? false),
  ).length;
  const showed = kept.filter(
    (row) => !row.hidden && (saved[row.from ?? 0]?.hidden ?? false),
  ).length;
  const kinds = [
    added.length > 0,
    removed.length > 0,
    reordered,
    relaid > 0,
    hid + showed > 0,
  ].filter(Boolean).length;
  const one = (row: Row | undefined) => {
    const kind = row === undefined ? undefined : sectionType(row.type);
    return kind === undefined ? "a section" : aSection(kind);
  };
  if (kinds === 0) return `Saved sections on ${where}`;
  if (kinds > 1) return `Changed sections on ${where}`;
  if (added.length > 0) {
    return added.length === 1
      ? `Added ${one(added[0])} to ${where}`
      : `Added ${String(added.length)} sections to ${where}`;
  }
  if (removed.length > 0) {
    return removed.length === 1
      ? `Removed ${one(removed[0])} from ${where}`
      : `Removed ${String(removed.length)} sections from ${where}`;
  }
  if (reordered) return `Reordered sections on ${where}`;
  if (relaid > 0) {
    return relaid === 1
      ? `Changed a layout on ${where}`
      : `Changed layouts on ${where}`;
  }
  if (showed === 0) {
    return hid === 1 ? `Hid a section on ${where}` : `Hid sections on ${where}`;
  }
  if (hid === 0) {
    return showed === 1
      ? `Showed a section on ${where}`
      : `Showed sections on ${where}`;
  }
  return `Hid and showed sections on ${where}`;
}

/** A saved section's heading as the list shows it. */
export function headingOf(section: JsonObject | DraftObject | null): string {
  if (section === null) return "No heading";
  const heading = own<Json | Draft>(section, "heading");
  if (typeof heading === "string" && heading !== "") return heading;
  if (isPlaceholder(heading) && isRecord(heading)) {
    const note = own<Json | Draft>(heading, "note");
    return `Heading still to fill in${typeof note === "string" && note !== "" ? `: ${note}` : ""}`;
  }
  return "No heading";
}
