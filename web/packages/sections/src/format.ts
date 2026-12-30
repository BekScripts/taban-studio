/**
 * Turns stored site file values into what a visitor reads: phone numbers,
 * opening hours, and links between pages.
 */
import type { OpeningPeriod, Page, SiteFile } from "@taban/site-types";

/**
 * A phone number for display. US and Canadian numbers (`+1` and ten digits)
 * read as `(904) 555-0142`; any other number is shown as stored. Links keep
 * the stored international form: `tel:+19045550142`.
 */
export function formatPhone(phone: string): string {
  const match = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(phone);
  if (!match) return phone;
  const [, area = "", exchange = "", line = ""] = match;
  return `(${area}) ${exchange}-${line}`;
}

/** A 24-hour `HH:MM` time as `8:00 AM` or `12:30 PM`. */
export function formatTime(time: string): string {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  const suffix = hours < 12 ? "AM" : "PM";
  const clock = hours % 12 === 0 ? 12 : hours % 12;
  return `${String(clock)}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

/** The weekdays, Monday first, with the names shown in opening hours. */
export const WEEKDAYS = [
  ["mon", "Monday"],
  ["tue", "Tuesday"],
  ["wed", "Wednesday"],
  ["thu", "Thursday"],
  ["fri", "Friday"],
  ["sat", "Saturday"],
  ["sun", "Sunday"],
] as const satisfies readonly (readonly [OpeningPeriod["day"], string])[];

/**
 * One weekday's opening hours, one line for each period in the order the
 * site file lists them (`8:00 AM – 12:00 PM`), or `["Closed"]` when it has
 * none.
 */
export function formatDay(
  periods: readonly OpeningPeriod[],
  day: OpeningPeriod["day"],
): readonly string[] {
  const spans = periods
    .filter((period) => period.day === day)
    .map(
      (period) => `${formatTime(period.opens)} – ${formatTime(period.closes)}`,
    );
  return spans.length > 0 ? spans : ["Closed"];
}

/** A page's path: `/` for the home page, `/<slug>/` for the others. */
export function pageHref(slug: string): string {
  return slug === "" ? "/" : `/${slug}/`;
}

/**
 * The site's first visible quote form: the slug of its page and its section
 * id. Null when the site has none.
 */
export function quoteSection(
  site: SiteFile,
): { readonly slug: string; readonly id: string } | null {
  for (const candidate of site.pages) {
    for (const section of candidate.sections) {
      if (section.type === "quote_form" && !section.hidden) {
        return { slug: candidate.slug, id: section.id };
      }
    }
  }
  return null;
}

/**
 * Where the quote button goes: the first visible quote form on the site,
 * as `#<id>` on its own page or `/<slug>/#<id>` from another, or `#quote`
 * when the site has none.
 */
export function quoteHref(site: SiteFile, page: Page): string {
  const form = quoteSection(site);
  if (form === null) return "#quote";
  return form.slug === page.slug
    ? `#${form.id}`
    : `${pageHref(form.slug)}#${form.id}`;
}

/** The address on one line, as a maps search reads it. */
export function addressLine(address: {
  readonly street: string;
  readonly city: string;
  readonly region: string;
  readonly postal_code: string;
}): string {
  return `${address.street}, ${address.city}, ${address.region} ${address.postal_code}`;
}

/** The maps search the directions link opens when the file sets no maps_url. */
export const MAPS_SEARCH = "https://www.google.com/maps/search/?api=1&query=";

/**
 * Where "Get directions" goes: the business's own `maps_url`, or a maps
 * search for its address. A plain link a visitor chooses to follow; no map
 * is ever embedded and nothing loads from a maps host.
 */
export function directionsHref(
  address: Parameters<typeof addressLine>[0],
  mapsUrl: string | null | undefined,
): string {
  return mapsUrl ?? MAPS_SEARCH + encodeURIComponent(addressLine(address));
}
