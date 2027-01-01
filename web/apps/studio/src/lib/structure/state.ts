/**
 * The structure controls' parts and form state (#36): the Look, the Main
 * button, and each page's section list. Each is one form with one Save, and
 * one version per save, beside the content editor's parts.
 *
 * Pure: the site page and its `saveStructure` action build the state here,
 * and do the calls to the API.
 */
import type { ThemeContrastOut } from "@taban/services";

import type { ShownFailure } from "../respond.ts";
import { isRecord, own } from "../site-editor/draft.ts";
import type { LocatedError } from "../site-editor/errors.ts";
import { siteLocation } from "../site-editor/errors.ts";
import { mediaOptions } from "../site-editor/media.ts";
import { companion, fieldId, item, within } from "../site-editor/paths.ts";
import type { ErrorLink } from "../site-editor/render.ts";
import { errorLinks, pathsOf, renderPart } from "../site-editor/render.ts";
import type { Json, JsonObject } from "../site-editor/schema.ts";
import type { Conflict } from "../site-editor/state.ts";
import type { Control, Hidden, Option } from "../site-editor/tree.ts";

import type { ActionChoice } from "./action.ts";
import { ACTION_NAME, actionChoices } from "./action.ts";
import type { Named } from "./catalogue.ts";
import { MOTIONS, THEMES, palettesFor, sectionType } from "./catalogue.ts";
import type { LookField, LookValues, Panel } from "./look.ts";
import { LOOK_NAMES, lookOf, panelFor } from "./look.ts";
import type { AddGroup } from "./new-section.ts";
import { addGroups } from "./new-section.ts";
import type { Addition, PageRef, Row } from "./sections.ts";
import {
  ADD_AT_NAME,
  ADD_NAME,
  QUOTE_MESSAGE,
  headingOf,
  listPath,
  needsPart,
  openRows,
  savedSections,
} from "./sections.ts";

/** A structure part: what it is, and for a section list, which page. */
export type StructurePart =
  | {
      readonly kind: "look" | "action";
      readonly key: string;
      readonly label: string;
    }
  | {
      readonly kind: "sections";
      readonly key: string;
      readonly label: string;
      readonly page: PageRef;
    };

/** The structure parts of a site: the Look, the Main button, then each page's sections. */
export function structureParts(site: JsonObject): StructurePart[] {
  const pages = own<Json>(site, "pages");
  const list = Array.isArray(pages) ? (pages as readonly Json[]) : [];
  return [
    { kind: "look", key: "look", label: "Look" },
    { kind: "action", key: "action", label: "Main button" },
    ...list.map((page, index): StructurePart => {
      const record = isRecord(page) ? page : {};
      const slug = own(record, "slug");
      const label = own(record, "nav_label");
      return {
        kind: "sections",
        key: `sections:${typeof slug === "string" ? slug : ""}`,
        label: `Sections on ${typeof label === "string" ? label : `page ${String(index + 1)}`}`,
        page: { index, slug: typeof slug === "string" ? slug : "" },
      };
    }),
  ];
}

/** A structure part by the key in the page's address or the form, through a map. */
export function structurePartFor(
  site: JsonObject,
  key: string,
): StructurePart | undefined {
  return new Map(structureParts(site).map((part) => [part.key, part])).get(key);
}

/** The Look form, as drawn. */
export interface LookView {
  readonly kind: "look";
  readonly values: LookValues;
  readonly errors: Partial<Record<LookField, string>>;
  readonly names: Readonly<Record<LookField, string>>;
  readonly ids: Readonly<Record<LookField, string>>;
  readonly themes: readonly Named[];
  readonly palettes: readonly Named[];
  readonly motions: typeof MOTIONS;
  readonly panel: Panel | undefined;
}

/** The Main button form, as drawn. */
export interface ActionView {
  readonly kind: "action";
  readonly name: string;
  readonly id: string;
  readonly value: string;
  readonly choices: readonly ActionChoice[];
  readonly error: string | undefined;
}

/** One section in the list, as drawn. */
export interface RowView {
  readonly path: string;
  readonly id: string;
  readonly position: number;
  readonly hidden: readonly Hidden[];
  readonly title: string;
  readonly heading: string;
  /** The saved id, or a note that a new section gets one when saved. */
  readonly sectionId: string;
  readonly isNew: boolean;
  readonly hint: string | undefined;
  readonly layout: {
    readonly name: string;
    readonly id: string;
    readonly value: string;
    readonly options: readonly Option[];
    readonly hint: string | undefined;
    readonly error: string | undefined;
  };
  readonly visibility: {
    readonly name: string;
    readonly id: string;
    readonly shown: Hidden;
    readonly checked: boolean;
    readonly error: string | undefined;
  };
  readonly error: string | undefined;
  /** The quote rule refused this: link to the Main button. */
  readonly quote: boolean;
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
  readonly confirming: boolean;
  /** A new section's fields the team gives: drawn as the content editor draws them. */
  readonly needs: readonly Control[];
}

/** The section list form, as drawn. */
export interface SectionsView {
  readonly kind: "sections";
  readonly path: string;
  readonly id: string;
  readonly count: Hidden;
  readonly rows: readonly RowView[];
  readonly error: string | undefined;
  readonly quote: boolean;
  readonly add: {
    readonly name: string;
    readonly id: string;
    readonly atName: string;
    readonly atId: string;
    readonly groups: readonly AddGroup[];
    readonly at: readonly Option[];
    /** The section and place chosen so far; empty for none, or the end. */
    readonly chosen: Addition;
    readonly error: string | undefined;
  };
  readonly focus: number | undefined;
}

/** What a structure form shows. */
export interface StructureState {
  readonly part: string;
  readonly label: string;
  /** The version the form is drawn from, and saves on top of. */
  readonly base: string;
  /**
   * The version the form is drawn from, in the answer to a failed or refused
   * save with JavaScript off: see `opened-field.ts`. Never for a save.
   */
  readonly opened?: string;
  readonly view: LookView | ActionView | SectionsView;
  readonly errors: readonly ErrorLink[];
  readonly elsewhere: readonly string[];
  readonly status?: string;
  readonly saved?: number;
  readonly conflict?: Conflict;
  readonly failure?: ShownFailure;
}

/** Errors from the API, placed: by path where the form shows one, otherwise in words. */
interface Placed {
  readonly fields: Map<string, string>;
  readonly elsewhere: string[];
}

function join(fields: Map<string, string>, path: string, message: string) {
  const before = fields.get(path);
  fields.set(path, before === undefined ? message : `${before} ${message}`);
}

/** Places the API's errors on the paths in `shown`, walking up from each location. */
function place(
  errors: readonly LocatedError[],
  shown: (location: string) => string | undefined,
): Placed {
  const fields = new Map<string, string>();
  const elsewhere: string[] = [];
  for (const error of errors) {
    const location = siteLocation(error.location);
    const path = location === undefined ? undefined : shown(location);
    if (path === undefined) {
      elsewhere.push(
        location === undefined || location === ""
          ? error.message
          : `${location}: ${error.message}`,
      );
    } else {
      join(fields, path, error.message);
    }
  }
  return { fields, elsewhere };
}

function common(
  part: StructurePart,
  base: string,
  view: StructureState["view"],
  errors: readonly ErrorLink[],
  elsewhere: readonly string[],
): StructureState {
  return { part: part.key, label: part.label, base, view, errors, elsewhere };
}

/** The Look form's state. */
export function lookState(
  site: JsonObject,
  part: StructurePart,
  base: string,
  values: LookValues = lookOf(site),
  local: ReadonlyMap<LookField, string> = new Map(),
  apiErrors: readonly LocatedError[] = [],
  answer?: ThemeContrastOut,
): StructureState {
  const fields = Object.keys(LOOK_NAMES) as LookField[];
  const byName = new Map(fields.map((field) => [LOOK_NAMES[field], field]));
  const placed = place(apiErrors, (location) =>
    byName.has(location) ? location : undefined,
  );
  const errors: Partial<Record<LookField, string>> = {};
  for (const field of fields) {
    const message =
      local.get(field) ?? placed.fields.get(LOOK_NAMES[field]) ?? undefined;
    if (message !== undefined) errors[field] = message;
  }
  const ids = Object.fromEntries(
    fields.map((field) => [field, fieldId(LOOK_NAMES[field])]),
  ) as Record<LookField, string>;
  const labels: Record<LookField, string> = {
    theme: "Theme",
    palette: "Palette",
    primary: "Primary colour",
    accent: "Accent colour",
    motion: "Motion",
  };
  const links = fields.flatMap((field): ErrorLink[] => {
    const message = errors[field];
    return message === undefined
      ? []
      : [{ id: ids[field], label: labels[field], message }];
  });
  return common(
    part,
    base,
    {
      kind: "look",
      values,
      errors,
      names: LOOK_NAMES,
      ids,
      themes: THEMES,
      palettes: palettesFor(values.theme),
      motions: MOTIONS,
      panel:
        answer === undefined
          ? undefined
          : panelFor(values, answer, lookOf(site)),
    },
    links,
    placed.elsewhere,
  );
}

/** The Main button form's state. */
export function actionState(
  site: JsonObject,
  part: StructurePart,
  base: string,
  value: string,
  local?: string,
  apiErrors: readonly LocatedError[] = [],
): StructureState {
  // A booking or order refused for want of its link is about this choice.
  const about = new Set([
    ACTION_NAME,
    "business.booking_url",
    "business.order_url",
  ]);
  const placed = place(apiErrors, (location) =>
    about.has(location) ? ACTION_NAME : undefined,
  );
  const error = local ?? placed.fields.get(ACTION_NAME);
  const id = fieldId(ACTION_NAME);
  return common(
    part,
    base,
    {
      kind: "action",
      name: ACTION_NAME,
      id,
      value,
      choices: actionChoices(site),
      error,
    },
    error === undefined ? [] : [{ id, label: "Main button", message: error }],
    placed.elsewhere,
  );
}

/** Options for where a new section goes: before each row, or at the end. */
function places(rows: readonly RowView[]): Option[] {
  return [
    ...rows.map((_, index) => ({
      value: String(index),
      label:
        index === 0
          ? "At the top"
          : `After ${String(index)}: ${rows[index - 1]?.title ?? ""}`,
    })),
    { value: "", label: "At the end" },
  ];
}

/** The section list form's state. */
export function sectionsState(
  site: JsonObject,
  part: Extract<StructurePart, { kind: "sections" }>,
  base: string,
  rows: readonly Row[] = openRows(site, part.page),
  local: ReadonlyMap<string, string> = new Map(),
  apiErrors: readonly LocatedError[] = [],
  extra: {
    readonly confirm?: number;
    readonly focus?: number;
    readonly add?: Addition;
  } = {},
): StructureState {
  const { page } = part;
  const list = listPath(page);
  const saved = savedSections(site, page);
  const media = mediaOptions(site);
  const needsOf = rows.map((row, index) => {
    const path = item(list, index);
    const needs = row.from === null ? needsPart(row, path) : undefined;
    return needs === undefined || row.content === null
      ? undefined
      : { part: needs, draft: row.content };
  });
  const shownNeeds = needsOf.map((needs) =>
    needs === undefined
      ? new Set<string>()
      : pathsOf(
          renderPart({
            part: needs.part,
            site,
            draft: needs.draft,
            errors: new Map(),
            media,
          }),
        ),
  );
  const placed = place(apiErrors, (location) => {
    if (location === list) return list;
    for (const [index] of rows.entries()) {
      const path = item(list, index);
      if (!within(location, path)) continue;
      let at = location;
      while (at !== path) {
        if (shownNeeds[index]?.has(at) === true) return at;
        if (at === `${path}.layout` || at === `${path}.hidden`) return at;
        at = at.slice(0, Math.max(at.lastIndexOf("."), at.lastIndexOf("[")));
      }
      return path;
    }
    return undefined;
  });
  const fields = new Map([...placed.fields, ...local]);
  const links: ErrorLink[] = [];
  const listError = fields.get(list);
  if (listError !== undefined) {
    links.push({ id: fieldId(list), label: "Sections", message: listError });
  }
  const rowViews = rows.map((row, index): RowView => {
    const path = item(list, index);
    const kind = sectionType(row.type);
    const title = kind?.label ?? row.type;
    const id = fieldId(path);
    const layoutName = `${path}.layout`;
    const hiddenName = `${path}.hidden`;
    const savedSection = row.from === null ? null : (saved[row.from] ?? null);
    const needs = needsOf[index];
    const needsTree =
      needs === undefined
        ? undefined
        : renderPart({
            part: needs.part,
            site,
            draft: needs.draft,
            errors: fields,
            media,
          });
    const error = fields.get(path);
    const layoutError = fields.get(layoutName);
    const hiddenError = fields.get(hiddenName);
    const position = index + 1;
    const name = `${String(position)}: ${title}`;
    if (error !== undefined) links.push({ id, label: name, message: error });
    if (layoutError !== undefined) {
      links.push({
        id: fieldId(layoutName),
        label: `${name}, layout`,
        message: layoutError,
      });
    }
    if (hiddenError !== undefined) {
      links.push({
        id: fieldId(hiddenName),
        label: `${name}, hide`,
        message: hiddenError,
      });
    }
    if (needsTree !== undefined) links.push(...errorLinks(needsTree));
    const hidden: Hidden[] = [
      {
        name: companion(path, "from"),
        value: row.from === null ? "new" : String(row.from),
      },
    ];
    if (row.from === null) {
      hidden.push({ name: companion(path, "type"), value: row.type });
      if (row.variant !== undefined) {
        hidden.push({ name: companion(path, "variant"), value: row.variant });
      }
    }
    const savedId = savedSection === null ? undefined : own(savedSection, "id");
    return {
      path,
      id,
      position,
      hidden,
      title,
      heading: headingOf(row.from === null ? row.content : savedSection),
      sectionId:
        typeof savedId === "string" ? savedId : "Gets its id when saved",
      isNew: row.from === null,
      hint:
        row.type === "team" && row.from === null
          ? "Add people only as the business names them."
          : undefined,
      layout: {
        name: layoutName,
        id: fieldId(layoutName),
        value: row.layout,
        options: (kind?.layouts ?? []).map((layout) => ({
          value: layout.id,
          label: layout.label,
        })),
        hint: kind?.layoutHint,
        error: layoutError,
      },
      visibility: {
        name: hiddenName,
        id: fieldId(hiddenName),
        shown: { name: companion(hiddenName, "shown"), value: "1" },
        checked: row.hidden,
        error: hiddenError,
      },
      error,
      quote: error === QUOTE_MESSAGE || hiddenError === QUOTE_MESSAGE,
      canMoveUp: index > 0,
      canMoveDown: index < rows.length - 1,
      confirming: extra.confirm === index,
      needs: needsTree?.children ?? [],
    };
  });
  const groups = addGroups(site);
  const at = places(rowViews);
  const offered = (options: readonly Option[], value: string | undefined) =>
    options.some((option) => option.value === value) ? (value ?? "") : "";
  const addError = fields.get(ADD_NAME);
  if (addError !== undefined) {
    links.push({
      id: fieldId(ADD_NAME),
      label: "Add a section",
      message: addError,
    });
  }
  return common(
    part,
    base,
    {
      kind: "sections",
      path: list,
      id: fieldId(list),
      count: { name: companion(list, "count"), value: String(rows.length) },
      rows: rowViews,
      error: listError,
      quote: listError === QUOTE_MESSAGE,
      add: {
        name: ADD_NAME,
        id: fieldId(ADD_NAME),
        atName: ADD_AT_NAME,
        atId: fieldId(ADD_AT_NAME),
        groups,
        at,
        chosen: {
          section: offered(
            groups.flatMap((group) => group.options),
            extra.add?.section,
          ),
          at: offered(at, extra.add?.at),
        },
        error: addError,
      },
      focus: extra.focus,
    },
    links,
    placed.elsewhere,
  );
}

/** A structure part as the version holds it, ready to change. */
export function openStructure(
  site: JsonObject,
  part: StructurePart,
  base: string,
): StructureState {
  switch (part.kind) {
    case "look":
      return lookState(site, part, base);
    case "action":
      return actionState(
        site,
        part,
        base,
        (own(site, ACTION_NAME) as string | undefined) ?? "",
      );
    case "sections":
      return sectionsState(site, part, base);
  }
}
