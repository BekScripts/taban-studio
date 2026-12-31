/**
 * The content editor, as the site page's action uses it: open a part, read a
 * post back (applying an add, remove or move), and build the site file to
 * save. Pure; the schema is compiled by the caller and passed in.
 *
 * See `schema.ts` for how the schema becomes fields, `parts.ts` for what is
 * edited and what is structure, and `read.ts` for how a post is read.
 */
import type { Draft, Intent } from "./draft.ts";
import { applyIntent, parseIntent, toDraft } from "./draft.ts";
import type { LocatedError, PlacedErrors } from "./errors.ts";
import { placeErrors } from "./errors.ts";
import { mediaOptions } from "./media.ts";
import type { Part } from "./parts.ts";
import { isFixedList } from "./parts.ts";
import { readPart, valueAt, withPart } from "./read.ts";
import { pathsOf, renderPart } from "./render.ts";
import type { JsonObject } from "./schema.ts";
import type { GroupControl } from "./tree.ts";

/** A part's draft as the version holds it. */
export function openDraft(site: JsonObject, part: Part): Draft {
  return toDraft(part.node, valueAt(site, part.path));
}

/** What a post to a part asks for, and the draft it leaves. */
export type Post =
  | {
      /** Save, or save over a newer version: the draft is ready to send. */
      readonly kind: "save" | "overwrite";
      readonly draft: Draft;
      readonly errors: ReadonlyMap<string, string>;
    }
  | {
      /** A list was changed; nothing is saved. */
      readonly kind: "changed";
      readonly draft: Draft;
      readonly errors: ReadonlyMap<string, string>;
      readonly status: string;
    }
  | { readonly kind: "unknown" };

const STATUS: Readonly<
  Record<Exclude<Intent["kind"], "save" | "overwrite">, string>
> = {
  add: "Added a new one at the end.",
  remove: "Removed it.",
  up: "Moved it up.",
  down: "Moved it down.",
};

/**
 * Reads a post to a part. `intent` is the button pressed. An add, remove or
 * move changes the draft only, and keeps every error from the read off the
 * page: nothing was saved, so nothing has failed yet.
 */
export function readPost(
  part: Part,
  site: JsonObject,
  form: FormData,
  intent: string,
): Post {
  const wanted = parseIntent(intent);
  if (wanted === undefined) return { kind: "unknown" };
  const { draft, errors } = readPart(part, site, form);
  if (wanted.kind === "save" || wanted.kind === "overwrite") {
    return { kind: wanted.kind, draft, errors };
  }
  const changed = applyIntent(part.node, part.path, draft, wanted, isFixedList);
  if (changed === undefined) return { kind: "unknown" };
  return {
    kind: "changed",
    draft: changed,
    errors: new Map(),
    status: `${STATUS[wanted.kind]} Nothing is saved until you press Save.`,
  };
}

/** The site file to save: the version, with the part's draft in place. */
export function siteToSave(
  site: JsonObject,
  part: Part,
  draft: Draft,
): JsonObject {
  return withPart(site, part, draft);
}

/** A part's form, with errors from the reader and the API on their fields. */
export interface Form {
  readonly tree: GroupControl;
  /** Errors the form can't show on a field, in words. */
  readonly elsewhere: readonly string[];
}

/** Builds a part's form, placing the API's errors on the nearest fields. */
export function formFor(
  part: Part,
  site: JsonObject,
  draft: Draft,
  errors: ReadonlyMap<string, string> = new Map(),
  apiErrors: readonly LocatedError[] = [],
): Form {
  const input = { part, site, draft, media: mediaOptions(site) };
  let placed: PlacedErrors = { fields: errors, elsewhere: [] };
  if (apiErrors.length > 0) {
    const shown = pathsOf(renderPart({ ...input, errors: new Map() }));
    const fromApi = placeErrors(apiErrors, part, shown);
    placed = {
      fields: new Map([...fromApi.fields, ...errors]),
      elsewhere: fromApi.elsewhere,
    };
  }
  return {
    tree: renderPart({ ...input, errors: placed.fields }),
    elsewhere: placed.elsewhere,
  };
}
