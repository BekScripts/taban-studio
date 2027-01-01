/**
 * A site form drawn again as it was sent, for a save that failed before the
 * API could give its version: the membership check couldn't be made, or the
 * version couldn't be loaded (#114). Pure, and asks nobody anything.
 *
 * What was typed is read from this same post by the reader a save uses, on
 * top of the version the form carried (`opened.ts`). The button pressed isn't
 * applied: the form comes back as it stood, with the failure above it. An
 * open conflict isn't carried over: the next save asks the API about it.
 */
import { readText } from "./forms.ts";
import type { Unkept } from "./forms.ts";
import { postedVersion } from "./opened-field.ts";
import { readOpened, withOpened } from "./opened.ts";
import type { ShownFailure } from "./respond.ts";
import { siteIdOf } from "./routes.ts";
import { readPost } from "./site-editor/editor.ts";
import type { JsonObject } from "./site-editor/schema.ts";
import type { EditorState } from "./site-editor/state.ts";
import { editorState, partFor } from "./site-editor/state.ts";
import { readAction } from "./structure/action.ts";
import { readLook } from "./structure/look.ts";
import { readAddition, readRows } from "./structure/sections.ts";
import type { StructureState } from "./structure/state.ts";
import {
  actionState,
  lookState,
  sectionsState,
  structurePartFor,
} from "./structure/state.ts";

/** The longest part key: `sections:` and a page's slug. */
export const PART_MAX = 80;

/** What the browser sent, and the path it was sent to, from the proxy. */
export interface Sent {
  /** The form's last state, as the browser sent it back: never trusted. */
  readonly previous: unknown;
  readonly form: FormData;
  readonly path: string;
}

interface Opened {
  readonly siteId: string;
  readonly base: string;
  readonly key: string;
  readonly file: JsonObject;
  readonly posted: ReturnType<typeof postedVersion>;
}

/** The carried version, if it is the one this post was made on, for this page's site. */
function openedBy({ previous, form, path }: Sent): Opened | undefined {
  const siteId = siteIdOf(path);
  const base = readText(form, "base_version_id", 36).value;
  const key = readText(form, "part", PART_MAX).value;
  if (siteId === undefined) return undefined;
  const from = { siteId, versionId: base, part: key };
  const posted = postedVersion(previous, form);
  const file = readOpened(posted.text, from);
  return file === undefined ? undefined : { siteId, base, key, file, posted };
}

/** The content editor's form as it was sent, or no form if it can't be drawn. */
export function contentAsSent(
  sent: Sent,
  failure: ShownFailure,
): EditorState | Unkept {
  const opened = openedBy(sent);
  if (opened === undefined) return { kept: false, failure };
  const { siteId, base, key, file, posted } = opened;
  const part = partFor(file, key);
  if (part === undefined) return { kept: false, failure };
  const post = readPost(part, file, sent.form, "save");
  if (post.kind === "unknown") return { kept: false, failure };
  const state = editorState(file, part, base, post.draft);
  return { ...withOpened(state, siteId, file, posted), failure };
}

/** A structure part's form as it was sent, or no form if it can't be drawn. */
export function structureAsSent(
  sent: Sent,
  failure: ShownFailure,
): StructureState | Unkept {
  const opened = openedBy(sent);
  if (opened === undefined) return { kept: false, failure };
  const { siteId, base, key, file, posted } = opened;
  const state = structureState(file, key, base, sent.form);
  return state === undefined
    ? { kept: false, failure }
    : { ...withOpened(state, siteId, file, posted), failure };
}

function structureState(
  file: JsonObject,
  key: string,
  base: string,
  form: FormData,
): StructureState | undefined {
  const part = structurePartFor(file, key);
  switch (part?.kind) {
    case undefined:
      return undefined;
    case "look":
      return lookState(file, part, base, readLook(form).values);
    case "action":
      return actionState(file, part, base, readAction(file, form).value);
    case "sections": {
      const read = readRows(file, part.page, form);
      return read === undefined
        ? undefined
        : sectionsState(file, part, base, read.rows, new Map(), [], {
            add: readAddition(form),
          });
    }
  }
}
