/**
 * The words on the site's main button, chosen by the primary action and the
 * kind of business, so a restaurant's booking button reads "Book a table"
 * and a salon's "Book an appointment". English interface strings, like the
 * others in the library.
 *
 * The rule for this table: a label must never imply a service the business
 * has not stated. "Book a table" only says what booking a restaurant is;
 * a label such as "Ask about catering" would claim a service the site file
 * does not, so it is not here. A quote is "Get a quote" for every kind.
 */
import type { SiteFile } from "@solise/site-types";

export type ActionKind = Exclude<SiteFile["primary_action"], "call">;
export type BusinessKind = SiteFile["business"]["kind"];

const DEFAULTS: Readonly<Record<ActionKind, string>> = {
  quote: "Get a quote",
  booking: "Book online",
  order: "Order online",
};

const BY_KIND: Readonly<
  Record<ActionKind, Partial<Readonly<Record<BusinessKind, string>>>>
> = {
  quote: {},
  booking: {
    food: "Book a table",
    beauty: "Book an appointment",
    wellness: "Book an appointment",
    health: "Book an appointment",
    pet_care: "Book an appointment",
    fitness: "Book a class",
    education: "Book a lesson",
    trade: "Book a visit",
    home_services: "Book a visit",
    auto: "Book a service",
  },
  order: {
    retail: "Shop online",
  },
};

/**
 * The label for an action's button. A call button is the phone number
 * itself and does not come from here.
 */
export function actionLabel(action: ActionKind, kind: BusinessKind): string {
  return BY_KIND[action][kind] ?? DEFAULTS[action];
}

/**
 * The kinds where customers book a person, not only the business: a
 * stylist, a therapist, a trainer, a tutor, a groomer. For these a team
 * member's own booking button reads "Book with <first name>". For every
 * other kind (a restaurant, a plumber, a garage, a shop) booking a named
 * person would promise something the business may not offer, so the button
 * keeps the business's own booking label ("Book a table"), and the person's
 * name is in its accessible name only.
 */
const PERSON_KINDS: ReadonlySet<BusinessKind> = new Set<BusinessKind>([
  "beauty",
  "wellness",
  "health",
  "fitness",
  "education",
  "pet_care",
]);

/**
 * A team member's booking button: the words it shows, and its accessible
 * name, which always carries the member's full name and begins with the
 * words shown (WCAG 2.5.3).
 *
 * @param kind - The business's kind.
 * @param name - The member's full name, or null while it is a placeholder.
 */
export function personBookingLabel(
  kind: BusinessKind,
  name: string | null,
): { readonly label: string; readonly accessibleName: string } {
  const plain = actionLabel("booking", kind);
  if (name === null) return { label: plain, accessibleName: plain };
  const full = name.trim().split(/\s+/u).join(" ");
  if (!PERSON_KINDS.has(kind)) {
    return { label: plain, accessibleName: `${plain} with ${full}` };
  }
  const first = full.split(" ")[0] ?? full;
  return { label: `Book with ${first}`, accessibleName: `Book with ${full}` };
}
