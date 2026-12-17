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
