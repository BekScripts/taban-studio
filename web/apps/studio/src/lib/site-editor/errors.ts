/**
 * Placing the API's errors on the editor's fields.
 *
 * The API reports a site file problem at a location such as
 * `body.site_file.pages[0].sections[2].heading`: the field's own name, once
 * the prefix is gone. A rule that spans fields names an object or a section
 * instead, so an error goes on the nearest control the form shows at or
 * above its location. One the form doesn't show (another part, or the whole
 * file) is listed in the summary, in words.
 */
import type { Part } from "./parts.ts";
import { inPart } from "./parts.ts";
import { parent } from "./paths.ts";

/** An error as the API reports it. */
export interface LocatedError {
  readonly location: string;
  readonly message: string;
}

/** The errors placed on fields, and the ones the form can't show. */
export interface PlacedErrors {
  readonly fields: ReadonlyMap<string, string>;
  readonly elsewhere: readonly string[];
}

const PREFIX = /^body\.site_file(?:\.|$)/;

/** A location in the site file, or undefined if it is about the request. */
export function siteLocation(location: string): string | undefined {
  return PREFIX.test(location) ? location.replace(PREFIX, "") : undefined;
}

/**
 * Places each error on the nearest path in `shown`, inside the part.
 * Several errors on one field are joined.
 */
export function placeErrors(
  errors: readonly LocatedError[],
  part: Part,
  shown: ReadonlySet<string>,
): PlacedErrors {
  const fields = new Map<string, string>();
  const elsewhere: string[] = [];
  for (const error of errors) {
    const location = siteLocation(error.location);
    let path =
      location !== undefined && inPart(part, location) ? location : undefined;
    while (path !== undefined && !shown.has(path)) {
      path = path === part.path ? undefined : parent(path);
    }
    if (path === undefined) {
      elsewhere.push(
        location === undefined || location === ""
          ? error.message
          : `${location}: ${error.message}`,
      );
      continue;
    }
    const before = fields.get(path);
    fields.set(
      path,
      before === undefined ? error.message : `${before} ${error.message}`,
    );
  }
  return { fields, elsewhere };
}
