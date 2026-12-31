/**
 * The Main button form: what the site's main buttons ask visitors to do.
 *
 * An action is offered only when the fact it needs is in the site: a phone
 * to call, a quote form that isn't hidden, a booking link, an order link. A
 * fact that is still a placeholder counts, since a placeholder already stops
 * the site being published. Python decides on save: a booking or order
 * without its link is refused there. The quote rule is the team app's own,
 * because the site file has no rule tying `quote` to a quote form.
 */
import { readText } from "../forms.ts";
import { isPlaceholder, isRecord, own } from "../site-editor/draft.ts";
import type { Json, JsonObject } from "../site-editor/schema.ts";

import { ACTIONS } from "./catalogue.ts";

/** One action, and whether the site has what it needs. */
export interface ActionChoice {
  readonly id: string;
  readonly label: string;
  /** Undefined when it is offered; otherwise what to add first. */
  readonly missing: string | undefined;
  /** Set when its fact is still a placeholder. */
  readonly waiting: boolean;
}

/** The field's name in the form: its place in the site file. */
export const ACTION_NAME = "primary_action";

function business(site: JsonObject): JsonObject {
  const value = own<Json>(site, "business");
  return isRecord(value) ? value : {};
}

/** Whether a business fact is set: a value, or a placeholder. */
function fact(site: JsonObject, key: string): "set" | "waiting" | "missing" {
  const value = own<Json>(business(site), key);
  if (value === undefined || value === null || value === "") return "missing";
  return isPlaceholder(value) ? "waiting" : "set";
}

/** Every section of every page, with whether it is hidden. */
export function sectionsOf(
  site: JsonObject,
): { readonly type: string; readonly hidden: boolean }[] {
  const pages = own<Json>(site, "pages");
  if (!Array.isArray(pages)) return [];
  return (pages as readonly Json[]).flatMap((page) => {
    const sections = isRecord(page) ? own<Json>(page, "sections") : undefined;
    if (!Array.isArray(sections)) return [];
    return (sections as readonly Json[]).flatMap((section) =>
      isRecord(section) && typeof own(section, "type") === "string"
        ? [
            {
              type: own(section, "type") as string,
              hidden: own(section, "hidden") === true,
            },
          ]
        : [],
    );
  });
}

/** Whether the site has a quote form that is shown. */
export function hasVisibleQuoteForm(site: JsonObject): boolean {
  return sectionsOf(site).some(
    (section) => section.type === "quote_form" && !section.hidden,
  );
}

/** The site's main button, as saved. */
export function actionOf(site: JsonObject): string {
  const value = own<Json>(site, ACTION_NAME);
  return typeof value === "string" ? value : "";
}

/** Each action, offered or with what it needs first. */
export function actionChoices(site: JsonObject): ActionChoice[] {
  const needs: Readonly<Record<string, () => ActionChoice["missing"]>> = {
    call: () =>
      fact(site, "phone") === "missing"
        ? "Add the business's phone number in Business first."
        : undefined,
    quote: () =>
      hasVisibleQuoteForm(site)
        ? undefined
        : "Add a quote form section to a page, or show a hidden one, first.",
    booking: () =>
      fact(site, "booking_url") === "missing"
        ? "Add the booking link in Business first."
        : undefined,
    order: () =>
      fact(site, "order_url") === "missing"
        ? "Add the online ordering link in Business first."
        : undefined,
  };
  const waiting: Readonly<Record<string, boolean>> = {
    call: fact(site, "phone") === "waiting",
    booking: fact(site, "booking_url") === "waiting",
    order: fact(site, "order_url") === "waiting",
  };
  return ACTIONS.map((action) => ({
    ...action,
    missing: needs[action.id]?.(),
    waiting: waiting[action.id] ?? false,
  }));
}

/** What a post chose, and what is wrong with it. */
export interface ReadAction {
  readonly value: string;
  readonly error: string | undefined;
}

/**
 * Reads the Main button form. Python decides whether a booking or order has
 * its link; the quote rule is checked here, since the site file has none.
 */
export function readAction(site: JsonObject, form: FormData): ReadAction {
  const value = readText(form, ACTION_NAME, 16).value;
  const choice = actionChoices(site).find((action) => action.id === value);
  if (choice === undefined) {
    return { value, error: "Choose one of the actions." };
  }
  return { value, error: value === "quote" ? choice.missing : undefined };
}

/** The site file with the main button set. */
export function siteWithAction(site: JsonObject, value: string): JsonObject {
  return actionOf(site) === value ? site : { ...site, [ACTION_NAME]: value };
}
