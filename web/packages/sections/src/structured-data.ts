/**
 * The page head's structured data: the business as a schema.org
 * `LocalBusiness`, written as a JSON-LD data block. It says only what the
 * page already shows, from the site file unchanged, and the site's own
 * address when the caller gives it: never a rating, a review, a price or
 * anything the file doesn't hold.
 */
import type { OpeningPeriod, SiteFile } from "@taban/site-types";

import { WEEKDAYS } from "./format.ts";
import type { BusinessKind } from "./labels.ts";
import { isPlaceholder } from "./placeholders.ts";
import { pageUrl } from "./site-url.ts";

/**
 * Where `renderPage` puts the structured data, when the caller asks for it.
 * Its `type` makes it a data block: a browser never runs it, and it loads
 * nothing.
 */
export const STRUCTURED_DATA_SLOT =
  '<script type="application/ld+json" data-structured-data=""></script>';

/**
 * The schema.org type for each kind of business: a more specific type only
 * where the kind maps to one cleanly, `LocalBusiness` otherwise. Every one is
 * a `LocalBusiness`, so every property `structuredData` writes is valid on
 * all of them. Never chosen from the free-text `trade`.
 */
export const SCHEMA_TYPES = {
  trade: "HomeAndConstructionBusiness",
  home_services: "LocalBusiness",
  beauty: "HealthAndBeautyBusiness",
  wellness: "HealthAndBeautyBusiness",
  food: "FoodEstablishment",
  fitness: "LocalBusiness",
  // MedicalBusiness would say more than `kind: health` promises.
  health: "LocalBusiness",
  auto: "AutomotiveBusiness",
  retail: "Store",
  education: "LocalBusiness",
  pet_care: "LocalBusiness",
  other: "LocalBusiness",
} as const satisfies Readonly<Record<BusinessKind, string>>;

export type SchemaType = (typeof SCHEMA_TYPES)[BusinessKind];

/** One opening period, as schema.org's `OpeningHoursSpecification`. */
export interface OpeningHoursData {
  readonly "@type": "OpeningHoursSpecification";
  /** A schema.org `DayOfWeek` member, such as `https://schema.org/Monday`. */
  readonly dayOfWeek: string;
  /** `HH:MM`, as the site file has it. */
  readonly opens: string;
  /** `HH:MM`. Earlier than `opens` for a period that runs past midnight. */
  readonly closes: string;
}

/** The business's address, as schema.org's `PostalAddress`. */
export interface PostalAddressData {
  readonly "@type": "PostalAddress";
  readonly streetAddress: string;
  readonly addressLocality: string;
  readonly addressRegion: string;
  readonly postalCode: string;
  readonly addressCountry?: string;
}

/** The structured data for a site, in the order its keys are written. */
export interface StructuredData {
  readonly "@context": "https://schema.org";
  readonly "@type": SchemaType;
  readonly name: string;
  /** The home page's address, when the caller gave the site's. */
  readonly url?: string;
  readonly telephone?: string;
  readonly openingHoursSpecification?: readonly OpeningHoursData[];
  readonly address?: PostalAddressData;
  readonly areaServed?: readonly string[];
  readonly sameAs?: readonly string[];
}

/** The social profiles, in the order `sameAs` lists them. */
const SOCIAL_KEYS = [
  "facebook",
  "instagram",
  "yelp",
  "google_business_profile",
] as const;

const DAY_NAMES: Readonly<Record<OpeningPeriod["day"], string>> =
  Object.fromEntries(WEEKDAYS) as Record<OpeningPeriod["day"], string>;

/**
 * Describes the business for search engines, from the site file and the
 * site's address.
 *
 * A placeholder is left out, never written as data. The address is written
 * only for a business customers visit (`serves` is `at_location` or `both`),
 * never for one that only travels to them, even when the file holds one;
 * the service areas only for a business that travels. That is exactly what
 * the page shows. `addressCountry` is the address's own `country`, which a
 * validated site file always holds; it is left out when absent, never
 * assumed.
 *
 * @param site - A site file that has passed validation in taban-domain.
 * @param siteUrl - The site's origin, from `siteOrigin`; without it, no
 *   `url` is written.
 * @returns The structured data, with each optional property present only
 *   when there is a real value for it.
 */
export function structuredData(
  site: SiteFile,
  siteUrl?: string,
): StructuredData {
  const { business } = site;
  const visited = business.serves !== "on_site";
  const travels = business.serves !== "at_location";

  const hours = isPlaceholder(business.hours) ? [] : business.hours.periods;
  const address =
    visited &&
    business.address !== undefined &&
    business.address !== null &&
    !isPlaceholder(business.address)
      ? business.address
      : null;
  const areas = travels
    ? (business.service_areas ?? []).filter(
        (area): area is string => !isPlaceholder(area),
      )
    : [];
  const social = business.social ?? {};
  const profiles = SOCIAL_KEYS.flatMap((key) => {
    const href = social[key];
    return href === undefined || href === null ? [] : [href];
  });

  return {
    "@context": "https://schema.org",
    "@type": SCHEMA_TYPES[business.kind],
    name: business.name,
    ...(siteUrl !== undefined && { url: pageUrl(siteUrl, "") }),
    ...(!isPlaceholder(business.phone) && { telephone: business.phone }),
    ...(hours.length > 0 && {
      openingHoursSpecification: hours.map((period) => ({
        "@type": "OpeningHoursSpecification" as const,
        dayOfWeek: `https://schema.org/${DAY_NAMES[period.day]}`,
        opens: period.opens,
        closes: period.closes,
      })),
    }),
    ...(address !== null && {
      address: {
        "@type": "PostalAddress" as const,
        streetAddress: address.street,
        addressLocality: address.city,
        addressRegion: address.region,
        postalCode: address.postal_code,
        ...(address.country !== undefined && {
          addressCountry: address.country,
        }),
      },
    }),
    ...(areas.length > 0 && { areaServed: areas }),
    ...(profiles.length > 0 && { sameAs: profiles }),
  };
}

/** Characters that could end or confuse a `<script>` element's text. */
const UNSAFE_IN_SCRIPT = /[<>&\u2028\u2029]/g;

/**
 * Writes structured data as JSON that is safe inside a `<script>` element.
 *
 * HTML ends a script's text at `</script` and decodes no entities inside it,
 * so escaping it as HTML would change the data, and leaving it alone would let
 * a business name close the element. Instead every `<`, `>` and `&`, and the
 * two line separators, becomes a JSON `\uXXXX` escape: the text can then hold
 * no tag at all, and `JSON.parse` reads back every value exactly as written.
 *
 * @param data - The structured data.
 * @returns The JSON text, with no `<` in it.
 */
export function jsonForScript(data: StructuredData): string {
  return JSON.stringify(data).replace(
    UNSAFE_IN_SCRIPT,
    (character) =>
      `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/**
 * The structured data's `<script>` element, ready to replace
 * `STRUCTURED_DATA_SLOT`.
 *
 * @param site - A site file that has passed validation in taban-domain.
 * @param siteUrl - The site's origin, or undefined to leave `url` out.
 * @returns The element, its text from `jsonForScript`.
 */
export function structuredDataScript(site: SiteFile, siteUrl?: string): string {
  const json = jsonForScript(structuredData(site, siteUrl));
  return `<script type="application/ld+json" data-structured-data="">${json}</script>`;
}
