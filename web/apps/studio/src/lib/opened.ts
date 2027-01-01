/**
 * The version a site form was opened from, carried in the form's own state,
 * so that a save that fails while the API is down can be drawn again with
 * what was typed (#114). The content editor and the section list read a post
 * on top of that version, and the API can't be asked for it then.
 *
 * It comes back from the browser, so it is untrusted, and is for drawing
 * only. It never decides who may do what, what a save is based on or how a
 * conflict ends, and nothing in it is sent to the API: a save reads its
 * version from the API, after the membership check.
 *
 * - **What goes out** is only what the part's form is drawn from: see
 *   `scopeOf`. A photo's storage key, or another page's words, never do.
 * - **What comes back** is used only for the same site, version and part, at
 *   most `OPENED_MAX_BYTES`, and only if it fits the site file's schema. It is
 *   built again from the schema's names, so an unknown one is dropped.
 */
import { isUuid } from "./ids.ts";
import {
  isPlaceholder,
  isRecord,
  own,
  variantOf,
} from "./site-editor/draft.ts";
import { isStructure } from "./site-editor/parts.ts";
import { child, item } from "./site-editor/paths.ts";
import type {
  Json,
  JsonObject,
  ObjectNode,
  SchemaNode,
} from "./site-editor/schema.ts";
import { NOTE_MAX } from "./site-editor/schema.ts";
import { SITE_SCHEMA, partFor } from "./site-editor/state.ts";
import { structurePartFor } from "./structure/state.ts";

/**
 * The most a carried version may be, in bytes of JSON: a quarter of what a
 * server action takes. A whole fixture site is under 16 KB. A bigger one
 * isn't carried, so its form can't be drawn again in an outage.
 */
export const OPENED_MAX_BYTES = 64_000;

/**
 * The most a form's state may be with its version, in bytes of JSON. With
 * JavaScript on, React posts the state twice (as the action's argument, and
 * in the hidden fields the server drew), beside the fields themselves, and a
 * server action refuses a post over 256 KB. This leaves the fields 36 KB. A
 * bigger form goes without its version: carrying one must not make a save too
 * big that would have fitted.
 */
export const STATE_MAX_BYTES = 113_000;

/** Which version of which site, and the part of it a form edits. */
export interface OpenedFrom {
  readonly siteId: string;
  readonly versionId: string;
  readonly part: string;
}

/** A value that doesn't fit the site file's schema. */
class Misfit extends Error {}

/** Path patterns still to match below a place; `*` is any list position. */
interface Scope {
  /** Everything here is in scope, but for structure. */
  readonly all: boolean;
  readonly rest: readonly (readonly string[])[];
}

const MEDIA = ["media.*.id", "media.*.kind", "media.*.alt"];

/** What a part's form is drawn from, or undefined if the file has no such part. */
function scopeOf(file: JsonObject, key: string): readonly string[] | undefined {
  const content = partFor(file, key);
  if (content !== undefined) {
    const place = content.path.replaceAll(/\[([0-9]+)\]/g, ".$1");
    return [
      place,
      "pages.*.slug",
      "pages.*.nav_label",
      // Structure, but the form says what a section is, and that it's hidden.
      `${place}.sections.*.type`,
      `${place}.sections.*.hidden`,
      ...MEDIA,
    ];
  }
  const structure = structurePartFor(file, key);
  switch (structure?.kind) {
    case undefined:
      return undefined;
    case "look":
      // Every value the Look form shows is in the post.
      return [];
    case "action":
      return [
        "business.phone",
        "business.booking_url",
        "business.order_url",
        "pages.*.sections.*.type",
        "pages.*.sections.*.hidden",
      ];
    case "sections":
      return [
        "pages.*.slug",
        "pages.*.nav_label",
        ...["id", "type", "layout", "hidden", "heading"].map(
          (name) => `pages.${String(structure.page.index)}.sections.*.${name}`,
        ),
        // What decides which sections can be added.
        "business.serves",
        "business.booking_url",
        ...MEDIA,
      ];
  }
}

/** The scope one step down, or undefined if nothing there is in it. */
function below(
  scope: Scope,
  step: string,
  path: string,
  parent: string,
): Scope | undefined {
  const rest = scope.rest
    .filter(([head]) => head === step || head === "*")
    .map((pattern) => pattern.slice(1));
  const all =
    rest.some((pattern) => pattern.length === 0) ||
    (scope.all && (isStructure(parent) || !isStructure(path)));
  return all || rest.length > 0 ? { all, rest } : undefined;
}

function fitObject(
  node: ObjectNode,
  value: JsonObject,
  path: string,
  scope: Scope,
): JsonObject {
  const fitted: Record<string, Json> = {};
  for (const spec of node.fields) {
    const at = child(path, spec.key);
    const inner = below(scope, spec.key, at, path);
    if (inner === undefined) continue;
    const entry = own<Json>(value, spec.key);
    if (entry !== undefined) {
      fitted[spec.key] = fit(spec.node, entry, at, inner);
    } else if (spec.required) {
      throw new Misfit();
    }
  }
  return fitted;
}

/** A value built again from the schema, holding only what is in scope. */
function fit(node: SchemaNode, value: Json, path: string, scope: Scope): Json {
  switch (node.kind) {
    case "text":
    case "media":
      if (typeof value === "string") return value;
      break;
    case "choice":
      if (node.options.some((option) => option === value)) return value;
      break;
    case "number":
      if (Number.isSafeInteger(value)) return value;
      break;
    case "boolean":
      if (typeof value === "boolean") return value;
      break;
    case "fixed":
      if (value === node.value) return value;
      break;
    case "nullable":
      return value === null ? null : fit(node.inner, value, path, scope);
    case "fillable": {
      if (!isPlaceholder(value)) return fit(node.inner, value, path, scope);
      if (!isRecord(value) || own<Json>(value, "placeholder") !== true) break;
      const note = own<Json>(value, "note");
      if (typeof note === "string" && note.length <= NOTE_MAX)
        return { placeholder: true, note };
      break;
    }
    case "list":
      if (Array.isArray(value)) {
        return (value as readonly Json[]).map((entry, index) => {
          const at = item(path, index);
          const inner = below(scope, String(index), at, path);
          return inner === undefined ? {} : fit(node.item, entry, at, inner);
        });
      }
      break;
    case "object":
      if (isRecord(value)) return fitObject(node, value, path, scope);
      break;
    case "union": {
      const variant = variantOf(node, value);
      if (variant !== undefined && isRecord(value))
        return fitObject(variant, value, path, scope);
    }
  }
  throw new Misfit();
}

/** A file cut down to what a part's form is drawn from, if it fits. */
function fitted(file: JsonObject, part: string): JsonObject | undefined {
  const patterns = scopeOf(file, part);
  if (patterns === undefined) return undefined;
  const rest = patterns.map((pattern) => pattern.split("."));
  try {
    return fitObject(SITE_SCHEMA.root, file, "", { all: false, rest });
  } catch (error) {
    if (error instanceof Misfit) return undefined;
    throw error;
  }
}

function bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * A form's state, carrying the version it was drawn from. The version is left
 * out if it is too big, would make the post too big, or doesn't fit the
 * schema.
 *
 * @param file The version's site file, as the API gave it.
 */
export function withOpened<
  State extends { readonly part: string; readonly base: string },
>(
  state: State,
  siteId: string,
  file: JsonObject,
): State & { readonly opened?: string } {
  const kept = fitted(file, state.part);
  if (kept === undefined) return state;
  const opened = JSON.stringify({
    site: siteId,
    version: state.base,
    part: state.part,
    file: kept,
  });
  if (bytes(opened) > OPENED_MAX_BYTES) return state;
  const carrying = { ...state, opened };
  return bytes(JSON.stringify(carrying)) > STATE_MAX_BYTES ? state : carrying;
}

/**
 * The version a form's last state carried, for drawing the form again.
 * Undefined unless it is for the site, version and part asked for, is small
 * enough, and fits the schema.
 *
 * @param previous The form's last state, as the browser sent it back.
 */
export function readOpened(
  previous: unknown,
  from: OpenedFrom,
): JsonObject | undefined {
  if (!isUuid(from.siteId) || !isUuid(from.versionId)) return undefined;
  if (typeof previous !== "object" || previous === null) return undefined;
  const text: unknown = Object.hasOwn(previous, "opened")
    ? (previous as { readonly opened?: unknown }).opened
    : undefined;
  // The length first: a string is never shorter in bytes than in characters.
  if (typeof text !== "string" || text.length > OPENED_MAX_BYTES)
    return undefined;
  if (bytes(text) > OPENED_MAX_BYTES) return undefined;
  let carried: Json;
  try {
    carried = JSON.parse(text) as Json;
  } catch {
    return undefined;
  }
  if (!isRecord(carried)) return undefined;
  const file = own<Json>(carried, "file");
  if (
    own<Json>(carried, "site") !== from.siteId ||
    own<Json>(carried, "version") !== from.versionId ||
    own<Json>(carried, "part") !== from.part ||
    !isRecord(file)
  ) {
    return undefined;
  }
  return fitted(file, from.part);
}
