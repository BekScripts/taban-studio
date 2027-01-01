/**
 * The intake form: turning a saved intake into the form's values, reading a
 * post back into an intake, and placing the API's errors on the form's
 * fields. Pure; the action in `app/(team)/clients/[clientId]/intake/edit/`
 * and the form component use it.
 *
 * How a field records its state:
 *
 * - a value typed means `known`;
 * - empty, with its "doesn't have one" box ticked, means `not_applicable`;
 * - empty, with nothing ticked, means `unknown`.
 *
 * A value typed and the box ticked is a field error. Hours are unknown while
 * every day is blank; once any day is filled, every day must have its times
 * or be ticked closed, since a blank day taken as closed would be a guess.
 * A service or other-link row with nothing in it is dropped, and clearing a
 * service's name removes it.
 *
 * Field names are flat and dotted, as in the intake: `contact.phone`,
 * `services.2.price`, `hours.mon.opens`. Every name read comes from the
 * lists here, never from the post.
 */
import type { FieldError, Intake } from "@taban/services";

import type { FormState } from "./forms.ts";
import {
  EMAIL_FORMAT,
  PHONE_FORMAT,
  normalisePhone,
  readText,
} from "./forms.ts";
import { BUSINESS_KINDS } from "./labels.ts";
import type { ShownFailure } from "./respond.ts";

type Business = NonNullable<Intake["business"]>;
type Contact = NonNullable<Intake["contact"]>;
type Presence = NonNullable<Intake["presence"]>;
type Service = NonNullable<Intake["services"]>[number];
type Hours = Extract<NonNullable<Intake["hours"]>, { state: "known" }>["value"];
type Period = Hours["periods"][number];
type Address = Extract<
  NonNullable<Business["address"]>,
  { state: "known" }
>["value"];
type Kind = Extract<NonNullable<Business["kind"]>, { state: "known" }>["value"];
type Serves = Extract<
  NonNullable<Business["serves"]>,
  { state: "known" }
>["value"];
type Package = Extract<
  NonNullable<Intake["package"]>,
  { state: "known" }
>["value"];
type Day = Period["day"];

/** A fact every business has: known, or not known yet. */
type Fact<T> =
  | { readonly state: "known"; readonly value: T }
  | { readonly state: "unknown" };

/** A fact a business may lack: known, not known yet, or not applicable. */
type OptionalFact<T> = Fact<T> | { readonly state: "not_applicable" };

export const DAYS: readonly (readonly [Day, string])[] = [
  ["mon", "Monday"],
  ["tue", "Tuesday"],
  ["wed", "Wednesday"],
  ["thu", "Thursday"],
  ["fri", "Friday"],
  ["sat", "Saturday"],
  ["sun", "Sunday"],
];

export const SERVES: ReadonlyMap<Serves, string> = new Map<Serves, string>([
  ["at_location", "Customers come to them"],
  ["on_site", "They go to customers"],
  ["both", "Both"],
]);

export const PACKAGES: ReadonlyMap<Package, string> = new Map<Package, string>([
  ["launch_page", "Launch Page"],
  ["business_site", "Business Site"],
  ["site_booking", "Site + Booking"],
]);

export const ADDRESS_PARTS: readonly (readonly [keyof Address, string])[] = [
  ["street", "Street and number"],
  ["city", "Town or city"],
  ["region", "State"],
  ["postal_code", "ZIP code"],
  ["country", "Country code"],
];

/** Facts with a "doesn't have one" box, and what the box says. */
export const NONE_LABELS: ReadonlyMap<string, string> = new Map([
  ["business.address", "No public address"],
  ["contact.booking_url", "No online booking"],
  ["contact.order_url", "No online ordering"],
  ["presence.website", "No website"],
  ["presence.facebook", "No Facebook page"],
  ["presence.google_business_profile", "No Google Business Profile"],
  ["presence.instagram", "No Instagram"],
]);

export const MAX_SERVICES = 40;
export const MAX_LINKS = 10;
const MAX_AREAS = 30;
/** Blank rows offered after the saved ones, and how many more "add rows" gives. */
export const BLANK_SERVICES = 3;
export const BLANK_LINKS = 2;

const LIMITS = {
  name: 100,
  trade: 60,
  place: 80,
  areas: 80 * MAX_AREAS + MAX_AREAS * 2,
  phone: 40,
  email: 254,
  link: 2048,
  service: 120,
  description: 300,
  price: 24,
  label: 30,
  note: 200,
  notes: 10_000,
  time: 5,
  choice: 40,
  country: 2,
} as const;

const HTTPS_LINK = /^https:\/\/\S+$/;
const WEB_LINK = /^https?:\/\/\S+$/;
const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const COUNTRY = /^[A-Z]{2}$/;

/** What the form shows after a post, or on first render. */
export interface IntakeFormState extends FormState<string> {
  /** How many service and other-link rows to show. */
  readonly rows: { readonly services: number; readonly links: number };
  /** The version the form is based on; empty before the first save. */
  readonly base: string;
  /** The version just saved, and how many facts it still misses. */
  readonly saved?:
    { readonly number: number; readonly missing: number } | undefined;
  /** A failure that is not about a field. */
  readonly failure?: ShownFailure | undefined;
  /** Someone saved the intake since this form was opened. */
  readonly conflict?:
    | { readonly id: string; readonly number: number; readonly savedAt: string }
    | undefined;
}

/** The form of a page that couldn't load the intake: see `unloaded.tsx`. */
export const UNOPENED_INTAKE: IntakeFormState = {
  values: {},
  errors: {},
  rows: { services: 0, links: 0 },
  base: "",
};

// --- from an intake to the form -------------------------------------------------------

/**
 * The first form's values, before anything is saved: the client's name and
 * kind. Nothing else is ever filled in for the team.
 */
export function firstValues(client: {
  readonly name: string;
  readonly business_kind: string;
}): Record<string, string> {
  return {
    "business.name": client.name.slice(0, LIMITS.name),
    "business.kind": client.business_kind,
    "business.address.country": "US",
  };
}

/** The form's values for a saved intake. */
export function intakeToValues(intake: Intake): Record<string, string> {
  const values: Record<string, string> = {};
  const business: Business = intake.business ?? {};
  const contact: Contact = intake.contact ?? {};
  const presence: Presence = intake.presence ?? {};
  const put = (name: string, fact: OptionalFact<string> | undefined) => {
    if (fact?.state === "known") values[name] = fact.value;
    if (fact?.state === "not_applicable") values[`${name}.none`] = "on";
  };
  put("business.name", business.name);
  put("business.trade", business.trade);
  put("business.kind", business.kind);
  put("business.serves", business.serves);
  values["business.address.country"] = "US";
  if (business.address?.state === "known") {
    for (const [part] of ADDRESS_PARTS) {
      values[`business.address.${part}`] = business.address.value[part];
    }
  }
  if (business.address?.state === "not_applicable") {
    values["business.address.none"] = "on";
  }
  values["business.service_areas"] = (business.service_areas ?? []).join("\n");
  put("contact.phone", contact.phone);
  put("contact.lead_email", contact.lead_email);
  put("contact.booking_url", contact.booking_url);
  put("contact.order_url", contact.order_url);
  (intake.services ?? []).forEach((service, index) => {
    values[`services.${String(index)}.name`] = service.name;
    values[`services.${String(index)}.description`] = service.description ?? "";
    put(`services.${String(index)}.price`, service.price);
  });
  if (intake.hours?.state === "known") {
    const { periods, note } = intake.hours.value;
    for (const [day] of DAYS) {
      const own = periods.filter((period) => period.day === day);
      if (own.length === 0) values[`hours.${day}.closed`] = "on";
      own.slice(0, 2).forEach((period, index) => {
        const suffix = index === 0 ? "" : "2";
        values[`hours.${day}.opens${suffix}`] = period.opens;
        values[`hours.${day}.closes${suffix}`] = period.closes;
      });
    }
    values["hours.note"] = note ?? "";
  }
  put("presence.website", presence.website);
  put("presence.facebook", presence.facebook);
  put("presence.google_business_profile", presence.google_business_profile);
  put("presence.instagram", presence.instagram);
  (presence.other_links ?? []).forEach((link, index) => {
    values[`presence.other_links.${String(index)}.label`] = link.label;
    values[`presence.other_links.${String(index)}.url`] = link.url;
  });
  put("package", intake.package);
  values.notes = intake.notes ?? "";
  return values;
}

/** The rows to show for an intake: its own, and some blank ones. */
export function rowsFor(
  intake: Intake | undefined,
  more: boolean,
): IntakeFormState["rows"] {
  const extra = more ? 2 : 1;
  return {
    services: Math.min(
      MAX_SERVICES,
      (intake?.services?.length ?? 0) + BLANK_SERVICES * extra,
    ),
    links: Math.min(
      MAX_LINKS,
      (intake?.presence?.other_links?.length ?? 0) + BLANK_LINKS * extra,
    ),
  };
}

// --- from the form to an intake -------------------------------------------------------

/** What a post reads as: an intake to save, or the fields at fault. */
export type ReadIntake =
  | {
      readonly ok: true;
      readonly intake: Intake;
      readonly values: Record<string, string>;
      readonly rows: IntakeFormState["rows"];
    }
  | { readonly ok: false; readonly state: IntakeFormState };

/** Reads the intake form, checking everything that can be checked here. */
export function readIntakeForm(form: FormData): ReadIntake {
  const values: Record<string, string> = {};
  const errors: Record<string, string> = {};
  const text = (name: string, max: number, message?: string): string => {
    const read = readText(form, name, max);
    values[name] = read.value;
    if (read.tooLong) {
      errors[name] = message ?? `Keep this to ${String(max)} characters.`;
    }
    return read.value;
  };
  const ticked = (name: string): boolean => {
    const on = readText(form, name, 2).value === "on";
    if (on) values[name] = "on";
    return on;
  };
  /** A fact typed as text: known if typed, otherwise not known yet. */
  const fact = (
    name: string,
    max: number,
    check?: (value: string) => string | undefined,
  ): Fact<string> => {
    const value = text(name, max);
    if (value === "") return { state: "unknown" };
    const problem = check?.(value);
    if (problem !== undefined) errors[name] ??= problem;
    return { state: "known", value };
  };
  /** As `fact`, but not applicable when its "doesn't have one" box is ticked. */
  const optional = (
    name: string,
    max: number,
    check?: (value: string) => string | undefined,
    noneBox = `${name}.none`,
  ): OptionalFact<string> => {
    const typed = fact(name, max, check);
    const none = ticked(noneBox);
    if (typed.state === "known" && none) {
      errors[name] = "Clear this, or untick the box: it can't be both.";
    }
    return typed.state === "unknown" && none
      ? { state: "not_applicable" }
      : typed;
  };
  const choice = <T extends string>(
    name: string,
    allowed: ReadonlyMap<T, string>,
  ): Fact<T> => {
    const value = text(name, LIMITS.choice);
    if (value === "") return { state: "unknown" };
    if (!allowed.has(value as T)) {
      errors[name] = "Choose one of the options.";
      return { state: "unknown" };
    }
    return { state: "known", value: value as T };
  };
  const httpsLink = (value: string) =>
    HTTPS_LINK.test(value)
      ? undefined
      : "Enter the full link, starting with https://.";
  const webLink = (value: string) =>
    WEB_LINK.test(value)
      ? undefined
      : "Enter the full link, starting with https:// or http://.";

  // The business
  const name = fact("business.name", LIMITS.name);
  const trade = fact("business.trade", LIMITS.trade);
  const kind = choice<Kind>("business.kind", BUSINESS_KINDS);
  const serves = choice<Serves>("business.serves", SERVES);
  const address = readAddress(form, values, errors, ticked);
  const areas = text("business.service_areas", LIMITS.areas)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  if (areas.length > MAX_AREAS) {
    errors["business.service_areas"] =
      `List at most ${String(MAX_AREAS)} places.`;
  } else if (areas.some((area) => area.length > LIMITS.place)) {
    errors["business.service_areas"] =
      `Keep each place to ${String(LIMITS.place)} characters.`;
  }

  // Contact
  const typedPhone = text("contact.phone", LIMITS.phone);
  let phone: Fact<string> = { state: "unknown" };
  if (typedPhone !== "") {
    const written = normalisePhone(typedPhone);
    if (written === undefined || !PHONE_FORMAT.test(written)) {
      errors["contact.phone"] ??=
        "Enter a US number with its area code, like 555 555 0123, or + and the country code.";
    } else {
      phone = { state: "known", value: written };
      values["contact.phone"] = written;
    }
  }
  const email = fact("contact.lead_email", LIMITS.email, (value) =>
    EMAIL_FORMAT.test(value)
      ? undefined
      : "Enter an email address, like leads@example.com.",
  );
  const booking = optional("contact.booking_url", LIMITS.link, httpsLink);
  const ordering = optional("contact.order_url", LIMITS.link, httpsLink);

  // Services
  const serviceRows = rowCount(form, "services.count", MAX_SERVICES);
  const services: Service[] = [];
  for (let index = 0; index < serviceRows; index++) {
    const at = `services.${String(index)}`;
    const serviceName = text(`${at}.name`, LIMITS.service);
    const description = text(`${at}.description`, LIMITS.description);
    if (serviceName === "") {
      // No name: the row is dropped, but what it held still comes back.
      text(`${at}.price`, LIMITS.price);
      ticked(`${at}.price.none`);
      continue;
    }
    services.push({
      name: serviceName,
      description: description === "" ? null : description,
      price: optional(`${at}.price`, LIMITS.price),
    });
  }

  // Hours
  const hours = readHours(errors, text, ticked);

  // Online presence
  const website = optional("presence.website", LIMITS.link, webLink);
  const facebook = optional("presence.facebook", LIMITS.link, httpsLink);
  const google = optional(
    "presence.google_business_profile",
    LIMITS.link,
    httpsLink,
  );
  const instagram = optional("presence.instagram", LIMITS.link, httpsLink);
  const linkRows = rowCount(form, "presence.other_links.count", MAX_LINKS);
  const links: { label: string; url: string }[] = [];
  for (let index = 0; index < linkRows; index++) {
    const at = `presence.other_links.${String(index)}`;
    const label = text(`${at}.label`, LIMITS.label);
    const url = text(`${at}.url`, LIMITS.link);
    if (label === "" && url === "") continue;
    if (label === "")
      errors[`${at}.label`] = "Say what this link is, such as Yelp.";
    const problem =
      url === "" ? "Enter the link, or clear its label." : webLink(url);
    if (problem !== undefined) errors[`${at}.url`] ??= problem;
    links.push({ label, url });
  }

  const sold = choice<Package>("package", PACKAGES);
  const notes = text("notes", LIMITS.notes);

  const rows = {
    services: Math.max(serviceRows, 1),
    links: Math.max(linkRows, 1),
  };
  if (Object.keys(errors).length > 0) {
    const base = readText(form, "base_version_id", 36).value;
    return { ok: false, state: { values, errors, rows, base } };
  }
  const intake: Intake = {
    format_version: 1,
    business: {
      name,
      trade,
      kind,
      serves,
      address,
      service_areas: areas,
    },
    contact: {
      phone,
      lead_email: email,
      booking_url: booking,
      order_url: ordering,
    },
    services,
    hours,
    presence: {
      website,
      facebook,
      google_business_profile: google,
      instagram,
      other_links: links,
    },
    package: sold,
    notes: notes === "" ? null : notes,
  };
  return { ok: true, intake, values, rows };
}

function rowCount(form: FormData, name: string, max: number): number {
  const count = Number(readText(form, name, 3).value);
  return Number.isInteger(count) && count >= 0 ? Math.min(count, max) : 0;
}

function readAddress(
  form: FormData,
  values: Record<string, string>,
  errors: Record<string, string>,
  ticked: (name: string) => boolean,
): OptionalFact<Address> {
  const parts: Partial<Record<keyof Address, string>> = {};
  for (const [part] of ADDRESS_PARTS) {
    const name = `business.address.${part}`;
    const max = part === "country" ? LIMITS.country : LIMITS.place;
    const read = readText(form, name, max);
    values[name] = part === "country" ? read.value.toUpperCase() : read.value;
    if (read.tooLong) errors[name] = `Keep this to ${String(max)} characters.`;
    parts[part] = values[name];
  }
  const none = ticked("business.address.none");
  const typed = ADDRESS_PARTS.filter(
    ([part]) => part !== "country" && parts[part] !== "",
  );
  if (typed.length === 0) {
    return none ? { state: "not_applicable" } : { state: "unknown" };
  }
  if (none) {
    errors["business.address"] =
      "Clear the address, or untick No public address: it can't be both.";
  }
  for (const [part, label] of ADDRESS_PARTS) {
    if (part === "country") continue;
    if (parts[part] === "") {
      errors[`business.address.${part}`] ??=
        `Enter the ${label.toLowerCase()}, or clear the address.`;
    }
  }
  const country = parts.country === "" ? "US" : (parts.country ?? "US");
  if (!COUNTRY.test(country)) {
    errors["business.address.country"] ??=
      "Enter a two-letter country code, such as US.";
  }
  values["business.address.country"] = country;
  return {
    state: "known",
    value: {
      street: parts.street ?? "",
      city: parts.city ?? "",
      region: parts.region ?? "",
      postal_code: parts.postal_code ?? "",
      country,
    },
  };
}

function readHours(
  errors: Record<string, string>,
  text: (name: string, max: number) => string,
  ticked: (name: string) => boolean,
): Fact<Hours> {
  const periods: Period[] = [];
  // Kept apart until it's clear the hours are being filled in at all.
  const dayErrors: Record<string, string> = {};
  let anything = false;
  for (const [day, dayName] of DAYS) {
    const at = `hours.${day}`;
    const closed = ticked(`${at}.closed`);
    const opens = text(`${at}.opens`, LIMITS.time);
    const closes = text(`${at}.closes`, LIMITS.time);
    const opens2 = text(`${at}.opens2`, LIMITS.time);
    const closes2 = text(`${at}.closes2`, LIMITS.time);
    const times = [opens, closes, opens2, closes2];
    if (closed || times.some((time) => time !== "")) anything = true;
    if (closed && times.some((time) => time !== "")) {
      dayErrors[at] = `Clear ${dayName}'s times, or untick Closed.`;
      continue;
    }
    if (closed) continue;
    const pair = (from: string, to: string, second: boolean) => {
      if (from === "" && to === "") return;
      if (from === "" || to === "" || !TIME.test(from) || !TIME.test(to)) {
        dayErrors[at] ??=
          `Give ${dayName}'s ${second ? "second " : ""}opening and closing times, like 08:00 and 17:00.`;
        return;
      }
      periods.push({ day, opens: from, closes: to });
    };
    pair(opens, closes, false);
    pair(opens2, closes2, true);
    if (opens === "" && closes === "" && opens2 === "" && closes2 === "") {
      dayErrors[at] = `Give ${dayName}'s times, or tick Closed.`;
    }
  }
  const note = text("hours.note", LIMITS.note);
  if (!anything) {
    // Hours not known yet: a blank day is never taken to be closed.
    if (note !== "") {
      errors["hours.note"] = "Fill in the hours too, or clear the note.";
    }
    return { state: "unknown" };
  }
  Object.assign(errors, dayErrors);
  if (periods.length === 0 && Object.keys(dayErrors).length === 0) {
    errors["hours.mon"] =
      "Give at least one day's times: every day can't be closed.";
  }
  return {
    state: "known",
    value: { periods, note: note === "" ? null : note },
  };
}

// --- from the API's errors to the form ------------------------------------------------

/**
 * Places the API's `request.invalid` errors on the form's fields. A location
 * names the field at fault, as `body.intake.contact.phone.known.value`; any
 * error under the hours goes on the hours.
 */
export function intakeErrorsFrom(
  errors: readonly FieldError[],
): Record<string, string> {
  const found: Record<string, string> = {};
  for (const error of errors) {
    const path = error.location
      .replace(/^body\.intake\.?/, "")
      .split(".")
      .filter((part) => part !== "known" && part !== "value");
    const field = path[0] === "hours" ? "hours" : fieldOf(path);
    found[field] ??= "Check this: the API refused it.";
  }
  return found;
}

/** The form field a path in the intake belongs to. */
function fieldOf(path: readonly string[]): string {
  const [section = "", second, third, fourth] = path;
  if (section === "services" && second !== undefined) {
    return `services.${second}.${third ?? "name"}`;
  }
  if (
    section === "presence" &&
    second === "other_links" &&
    third !== undefined
  ) {
    return `presence.other_links.${third}.${fourth ?? "url"}`;
  }
  if (section === "business" && second === "address") {
    return third === undefined
      ? "business.address"
      : `business.address.${third}`;
  }
  return second === undefined ? section || "intake" : `${section}.${second}`;
}

/** The form element a field name is shown in: its id. */
export function fieldId(name: string): string {
  return name.replaceAll(".", "-");
}
