/**
 * The content editor's form state, and building it: on opening a part, and
 * after each post. Pure; the site page and its `saveContent` action use it,
 * and do the calls to the API.
 *
 * The schema is the one `make contracts` writes into `@taban/site-types`,
 * compiled once when the server starts: it is the same for every request,
 * and holds nothing about anyone.
 */
import { siteFileSchema } from "@taban/site-types";

import type { ShownFailure } from "../respond.ts";

import type { Draft } from "./draft.ts";
import type { Post } from "./editor.ts";
import { formFor, openDraft } from "./editor.ts";
import type { LocatedError } from "./errors.ts";
import type { Part } from "./parts.ts";
import { findPart, partsOf } from "./parts.ts";
import type { ErrorLink, JumpLink } from "./render.ts";
import { errorLinks, jumpLinks } from "./render.ts";
import type { CompiledSchema, JsonObject } from "./schema.ts";
import { compileSchema } from "./schema.ts";
import type { GroupControl } from "./tree.ts";

/** The site file's schema, compiled. */
export const SITE_SCHEMA: CompiledSchema = compileSchema(siteFileSchema);

/** Someone else's save, newer than the version the form was opened from. */
export interface Conflict {
  readonly id: string;
  readonly number: number;
  readonly savedAt: string;
}

/** What the content editor's form shows. */
export interface EditorState {
  /** The part being edited: `business`, `media` or `page:<slug>`. */
  readonly part: string;
  readonly label: string;
  /** The version the form is drawn from, and saves on top of. */
  readonly base: string;
  /**
   * The version the form is drawn from, in the answer to a failed or refused
   * save with JavaScript off: see `opened-field.ts`. Never for a save.
   */
  readonly opened?: string;
  readonly tree: GroupControl;
  /** Every error the form shows on a field, for the summary. */
  readonly errors: readonly ErrorLink[];
  /** Errors about something this part doesn't show. */
  readonly elsewhere: readonly string[];
  /** Links to each section of a page, or each photo and video. */
  readonly jump: readonly JumpLink[];
  /** A list was changed, and nothing saved. */
  readonly status?: string;
  /** The version this save made. */
  readonly saved?: number;
  readonly conflict?: Conflict;
  readonly failure?: ShownFailure;
}

/** A version's site file, if it is a JSON object. */
export function siteFileOf(value: unknown): JsonObject | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonObject)
    : undefined;
}

/** The parts of a site, from a version's site file. */
export function partsFor(site: JsonObject): Part[] {
  return partsOf(SITE_SCHEMA, site);
}

/** A part by the key in the page's address or the form. */
export function partFor(site: JsonObject, key: string): Part | undefined {
  return findPart(partsFor(site), key);
}

/** The state for a draft of a part, with any errors placed on its fields. */
export function editorState(
  site: JsonObject,
  part: Part,
  base: string,
  draft: Draft,
  errors: ReadonlyMap<string, string> = new Map(),
  apiErrors: readonly LocatedError[] = [],
): EditorState {
  const { tree, elsewhere } = formFor(part, site, draft, errors, apiErrors);
  return {
    part: part.key,
    label: part.label,
    base,
    tree,
    errors: errorLinks(tree),
    elsewhere,
    jump: jumpLinks(tree),
  };
}

/** A part as a version holds it, ready to edit. */
export function openState(
  site: JsonObject,
  part: Part,
  versionId: string,
): EditorState {
  return editorState(site, part, versionId, openDraft(site, part));
}

/** The state after a list was changed: the new draft, and what was done. */
export function changedState(
  site: JsonObject,
  part: Part,
  base: string,
  post: Extract<Post, { kind: "changed" }>,
): EditorState {
  return { ...editorState(site, part, base, post.draft), status: post.status };
}
