/**
 * The site forms: a new site's name, and a site file chosen from disk to save
 * as a site's new version. Reading and checking only, pure, so the server
 * actions and the tests share it. The site file itself is checked by the API,
 * never here: this only makes sure it is a JSON object of a sensible size.
 */
import type { FieldError } from "@taban/services";

import { readText } from "./forms.ts";
import { isUuid } from "./ids.ts";
import type { ShownFailure } from "./respond.ts";

/** The longest site name the API takes. */
export const SITE_NAME_MAX = 200;
/** The longest note saved with a version. */
export const NOTE_MAX = 500;
/**
 * The largest site file the form takes: a full site is about 10 KB, and a
 * server action takes at most 256 KB.
 */
export const SITE_FILE_MAX_BYTES = 200_000;
/** The most of the API's findings about a file the form lists. */
export const ISSUES_SHOWN = 20;

/** What the new-site form shows: the name as typed, and what's wrong. */
export interface SiteFormState {
  readonly name: string;
  readonly error?: string;
  readonly failure?: ShownFailure;
}

export const EMPTY_SITE_FORM: SiteFormState = { name: "" };

/** The new site's name, or the form to show again. */
export function readSiteForm(
  form: FormData,
):
  | { readonly ok: true; readonly name: string }
  | { readonly ok: false; readonly state: SiteFormState } {
  const name = readText(form, "name", SITE_NAME_MAX);
  if (name.value === "")
    return { ok: false, state: { name: "", error: "Give the site a name." } };
  if (name.tooLong) {
    return {
      ok: false,
      state: {
        name: name.value,
        error: `Use ${String(SITE_NAME_MAX)} characters or fewer.`,
      },
    };
  }
  return { ok: true, name: name.value };
}

/** The fields of the site file form that can be at fault. */
export type VersionField = "site_file" | "note";

/** What the site file form shows after a post. */
export interface VersionFormState {
  /** The note as typed. A chosen file can't be given back to the browser. */
  readonly note: string;
  readonly errors: Partial<Record<VersionField, string>>;
  /** The API's findings about the file, at most `ISSUES_SHOWN`. */
  readonly issues?: readonly string[];
  /** How many findings there were in all. */
  readonly issueCount?: number;
  /** The number of the version just saved. */
  readonly saved?: number;
  /** A newer version was saved since the page was opened: nothing was saved. */
  readonly conflict?: boolean;
  /** The version the post was based on, for a page that can't load it. */
  readonly base?: string;
  readonly failure?: ShownFailure;
}

export const EMPTY_VERSION_FORM: VersionFormState = { note: "", errors: {} };

/** What the form sends the API: the file, what it was based on, and a note. */
export interface VersionSave {
  readonly baseVersionId: string | null;
  readonly siteFile: Readonly<Record<string, unknown>>;
  readonly note: string | null;
}

/**
 * Reads the site file form: the chosen file, parsed as JSON, the version it
 * is based on (the one the page showed), and the note.
 */
export async function readVersionForm(
  form: FormData,
): Promise<
  | { readonly ok: true; readonly save: VersionSave }
  | { readonly ok: false; readonly state: VersionFormState }
> {
  const note = readText(form, "note", NOTE_MAX);
  const base = readText(form, "base_version_id", 36).value;
  const file = form.get("site_file");
  const errors: Partial<Record<VersionField, string>> = {};
  if (note.tooLong)
    errors.note = `Use ${String(NOTE_MAX)} characters or fewer.`;

  let siteFile: Readonly<Record<string, unknown>> | undefined;
  if (typeof file === "string" || file === null || file.size === 0) {
    errors.site_file = "Choose a site file to save.";
  } else if (file.size > SITE_FILE_MAX_BYTES) {
    errors.site_file = `This file is too large for a site file: the most is ${String(SITE_FILE_MAX_BYTES / 1000)} KB.`;
  } else {
    let parsed: unknown;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      parsed = undefined;
    }
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      siteFile = parsed as Record<string, unknown>;
    } else {
      errors.site_file = "This file isn't a site file: it must be JSON.";
    }
  }
  if (siteFile === undefined || Object.keys(errors).length > 0) {
    return { ok: false, state: { note: note.value, errors } };
  }
  return {
    ok: true,
    save: {
      baseVersionId: isUuid(base) ? base : null,
      siteFile,
      note: note.value === "" ? null : note.value,
    },
  };
}

/**
 * The API's findings about a refused site file, in words for the team: each
 * one's place in the file and what is wrong there, at most `ISSUES_SHOWN`.
 */
export function issuesFrom(errors: readonly FieldError[]): readonly string[] {
  return errors.slice(0, ISSUES_SHOWN).map((error) => {
    const place = error.location.replace(/^body\.site_file\.?/, "");
    return place === "" ? error.message : `${place}: ${error.message}`;
  });
}
