/**
 * Placeholders: facts the intake did not supply, which a site shows as a
 * marked badge in preview and must never publish with.
 */
import type { Placeholder, SiteFile } from "@solise/site-types";

/** A site file value that may still be a placeholder. */
export type Fillable<T> = T | Placeholder;

/** Where a placeholder sits in the site file, and what it needs. */
export interface PlaceholderLocation {
  /** A path in the site file, e.g. `business.service_areas[2]`. */
  readonly location: string;
  /** What is needed and from whom. */
  readonly note: string;
}

/** Whether a site file value is a placeholder rather than a real value. */
export function isPlaceholder(value: unknown): value is Placeholder {
  return (
    typeof value === "object" &&
    value !== null &&
    "placeholder" in value &&
    value.placeholder === true
  );
}

function* walk(value: unknown, path: string): Generator<[Placeholder, string]> {
  if (isPlaceholder(value)) {
    yield [value, path];
  } else if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      yield* walk(item, `${path}[${String(index)}]`);
    }
  } else if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      yield* walk(item, path ? `${path}.${key}` : key);
    }
  }
}

/**
 * Every placeholder in a site file, in file order, with the same locations
 * as `find_placeholders` in solise-domain.
 */
export function placeholderLocations(site: SiteFile): PlaceholderLocation[] {
  return [...walk(site, "")].map(([placeholder, location]) => ({
    location,
    note: placeholder.note,
  }));
}

/**
 * Each placeholder object in a site file, mapped to its location. Lets a
 * component name a placeholder's location without being handed its path.
 */
export function indexPlaceholders(
  site: SiteFile,
): WeakMap<Placeholder, string> {
  return new WeakMap(walk(site, ""));
}

/**
 * Thrown when a page is rendered for publishing and meets a placeholder: a
 * site with unresolved placeholders must never be published.
 */
export class UnpublishablePlaceholderError extends Error {
  /** Where the placeholder is in the site file. */
  readonly location: string;
  /** What is needed and from whom. */
  readonly note: string;

  constructor(location: string, note: string) {
    super(`Cannot publish: ${location} is a placeholder (${note})`);
    this.name = "UnpublishablePlaceholderError";
    this.location = location;
    this.note = note;
  }
}
