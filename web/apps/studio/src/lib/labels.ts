/**
 * The words the team app shows for the API's fixed values.
 *
 * Maps, not objects, so a value from a URL can never find an inherited
 * property.
 */
import type { BusinessKind, ClientOut } from "@taban/services";

/** Each kind of business, in the order the forms list them. */
export const BUSINESS_KINDS: ReadonlyMap<BusinessKind, string> = new Map<
  BusinessKind,
  string
>([
  ["trade", "Trade"],
  ["home_services", "Home services"],
  ["beauty", "Beauty"],
  ["wellness", "Wellness"],
  ["food", "Food and drink"],
  ["fitness", "Fitness"],
  ["health", "Health"],
  ["auto", "Auto"],
  ["retail", "Retail"],
  ["education", "Education"],
  ["pet_care", "Pet care"],
  ["other", "Other"],
]);

/** Where a client stands. */
export const CLIENT_STATUSES: ReadonlyMap<ClientOut["status"], string> =
  new Map<ClientOut["status"], string>([
    ["lead", "Lead"],
    ["active", "Active"],
    ["archived", "Archived"],
  ]);

/** The label for a value, or the value itself if it has none. */
export function labelOf<K extends string>(
  labels: ReadonlyMap<K, string>,
  value: K,
): string {
  return labels.get(value) ?? value;
}

/** The label for any text, from a map of labels, or the text itself. */
export function labelOfText(
  labels: ReadonlyMap<string, string>,
  value: string,
): string {
  return labels.get(value) ?? value;
}
