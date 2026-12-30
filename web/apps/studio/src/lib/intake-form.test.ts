import type { Intake } from "@taban/services";
import { describe, expect, it } from "vitest";

import {
  firstValues,
  intakeErrorsFrom,
  intakeToValues,
  readIntakeForm,
  rowsFor,
} from "./intake-form";

const CLIENT = { name: "Fernbrook Gutters", business_kind: "home_services" };

function form(
  fields: Readonly<Record<string, string>>,
  rows = { services: 3, links: 2 },
): FormData {
  const data = new FormData();
  data.set("services.count", String(rows.services));
  data.set("presence.other_links.count", String(rows.links));
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

function read(fields: Readonly<Record<string, string>>): Intake {
  const result = readIntakeForm(form(fields));
  if (!result.ok) throw new Error(JSON.stringify(result.state.errors));
  return result.intake;
}

function errorsOf(fields: Readonly<Record<string, string>>): string[] {
  const result = readIntakeForm(form(fields));
  return result.ok ? [] : Object.keys(result.state.errors).sort();
}

const WEEK = {
  "hours.mon.opens": "08:00",
  "hours.mon.closes": "17:00",
  "hours.tue.opens": "08:00",
  "hours.tue.closes": "12:00",
  "hours.tue.opens2": "13:00",
  "hours.tue.closes2": "17:00",
  "hours.wed.closed": "on",
  "hours.thu.closed": "on",
  "hours.fri.closed": "on",
  "hours.sat.closed": "on",
  "hours.sun.closed": "on",
};

const FULL: Intake = {
  format_version: 1,
  business: {
    name: { state: "known", value: "Fernbrook Gutters" },
    trade: { state: "known", value: "gutter cleaner" },
    kind: { state: "known", value: "home_services" },
    serves: { state: "known", value: "both" },
    address: {
      state: "known",
      value: {
        street: "12 Example Lane",
        city: "Springfield",
        region: "IL",
        postal_code: "62701",
        country: "US",
      },
    },
    service_areas: ["Springfield", "Chatham"],
  },
  contact: {
    phone: { state: "known", value: "+15555550123" },
    lead_email: { state: "known", value: "leads@fernbrook.example" },
    booking_url: { state: "not_applicable" },
    order_url: { state: "unknown" },
  },
  services: [
    {
      name: "Gutter cleaning",
      description: "Both storeys.",
      price: { state: "known", value: "from $90" },
    },
    { name: "Repairs", description: null, price: { state: "not_applicable" } },
  ],
  hours: {
    state: "known",
    value: {
      periods: [
        { day: "mon", opens: "08:00", closes: "17:00" },
        { day: "tue", opens: "08:00", closes: "12:00" },
        { day: "tue", opens: "13:00", closes: "17:00" },
      ],
      note: "Emergency call-outs any time",
    },
  },
  presence: {
    website: { state: "known", value: "http://fernbrook.example" },
    facebook: { state: "not_applicable" },
    google_business_profile: { state: "unknown" },
    instagram: { state: "unknown" },
    other_links: [{ label: "Yelp", url: "https://yelp.example/fernbrook" }],
  },
  package: { state: "known", value: "site_booking" },
  notes: "Owner prefers texts.",
};

describe("readIntakeForm", () => {
  it("reads an empty form as an intake where nothing is known yet", () => {
    const intake = read({});

    expect(intake.business?.name).toEqual({ state: "unknown" });
    expect(intake.business?.address).toEqual({ state: "unknown" });
    expect(intake.contact?.booking_url).toEqual({ state: "unknown" });
    expect(intake.hours).toEqual({ state: "unknown" });
    expect(intake.services).toEqual([]);
    expect(intake.package).toEqual({ state: "unknown" });
  });

  it("tells known, not known and not applicable apart", () => {
    const typed = read({ "presence.website": "http://fernbrook.example" });
    const none = read({ "presence.website.none": "on" });
    const blank = read({});

    expect(typed.presence?.website).toEqual({
      state: "known",
      value: "http://fernbrook.example",
    });
    expect(none.presence?.website).toEqual({ state: "not_applicable" });
    expect(blank.presence?.website).toEqual({ state: "unknown" });
  });

  it("refuses a value with its none box ticked", () => {
    expect(
      errorsOf({
        "contact.booking_url": "https://book.example",
        "contact.booking_url.none": "on",
      }),
    ).toEqual(["contact.booking_url"]);
  });

  it("writes a ten-digit phone number with +1, and shows it so", () => {
    const result = readIntakeForm(form({ "contact.phone": "(555) 555-0123" }));

    expect(result.ok && result.intake.contact?.phone).toEqual({
      state: "known",
      value: "+15555550123",
    });
    expect(result.ok && result.values["contact.phone"]).toBe("+15555550123");
  });

  it("guesses no country code, and keeps what was typed", () => {
    const result = readIntakeForm(form({ "contact.phone": "555-0123" }));

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(Object.keys(result.state.errors)).toEqual(["contact.phone"]);
    expect(result.state.values["contact.phone"]).toBe("555-0123");
  });

  it.each([
    ["contact.lead_email", "leads at fernbrook"],
    ["contact.booking_url", "http://book.example"],
    ["presence.facebook", "facebook.example/fernbrook"],
    ["presence.website", "fernbrook.example"],
  ])("refuses a malformed %s", (field, value) => {
    expect(errorsOf({ [field]: value })).toEqual([field]);
  });

  it("needs every part of an address once any part is typed", () => {
    expect(errorsOf({ "business.address.street": "12 Example Lane" })).toEqual([
      "business.address.city",
      "business.address.postal_code",
      "business.address.region",
    ]);
  });

  it("reads no address with its box ticked as not applicable, and an address as US by default", () => {
    const none = read({ "business.address.none": "on" });
    const typed = read({
      "business.address.street": "12 Example Lane",
      "business.address.city": "Springfield",
      "business.address.region": "IL",
      "business.address.postal_code": "62701",
      "business.address.country": "",
    });

    expect(none.business?.address).toEqual({ state: "not_applicable" });
    expect(
      typed.business?.address?.state === "known" &&
        typed.business.address.value.country,
    ).toBe("US");
  });

  it("reads service areas one per line, dropping blank lines", () => {
    const intake = read({
      "business.service_areas": " Springfield \n\nChatham\n",
    });

    expect(intake.business?.service_areas).toEqual(["Springfield", "Chatham"]);
  });

  it("reads hours, split shifts included", () => {
    const intake = read({ ...WEEK, "hours.note": "By appointment on Fridays" });

    expect(intake.hours).toEqual({
      state: "known",
      value: {
        periods: [
          { day: "mon", opens: "08:00", closes: "17:00" },
          { day: "tue", opens: "08:00", closes: "12:00" },
          { day: "tue", opens: "13:00", closes: "17:00" },
        ],
        note: "By appointment on Fridays",
      },
    });
  });

  it("never takes a blank day as closed once the hours are being filled in", () => {
    expect(
      errorsOf({ "hours.mon.opens": "08:00", "hours.mon.closes": "17:00" }),
    ).toEqual([
      "hours.fri",
      "hours.sat",
      "hours.sun",
      "hours.thu",
      "hours.tue",
      "hours.wed",
    ]);
  });

  it.each([
    [{ ...WEEK, "hours.wed.opens": "09:00" }, "hours.wed"],
    [{ ...WEEK, "hours.mon.closes": "" }, "hours.mon"],
    [{ ...WEEK, "hours.mon.opens": "8am" }, "hours.mon"],
    [{ "hours.note": "24/7" }, "hours.note"],
  ])("refuses hours that don't add up (%#)", (fields, field) => {
    expect(errorsOf(fields)).toEqual([field]);
  });

  it("refuses a week that is closed every day", () => {
    const closed = Object.fromEntries(
      ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [
        `hours.${day}.closed`,
        "on",
      ]),
    );

    expect(errorsOf(closed)).toEqual(["hours.mon"]);
  });

  it("drops a service row with no name, and reads a price nobody publishes", () => {
    const intake = read({
      "services.0.name": "Gutter cleaning",
      "services.0.price.none": "on",
      "services.1.name": "",
      "services.1.description": "left behind",
      "services.2.name": "Repairs",
      "services.2.price": "from $60",
    });

    expect(intake.services).toEqual([
      {
        name: "Gutter cleaning",
        description: null,
        price: { state: "not_applicable" },
      },
      {
        name: "Repairs",
        description: null,
        price: { state: "known", value: "from $60" },
      },
    ]);
  });

  it("reads only as many rows as the form says, up to the limit", () => {
    const data = form(
      { "services.5.name": "Hidden" },
      { services: 2, links: 0 },
    );
    const many = form({}, { services: 999, links: 999 });

    const result = readIntakeForm(data);
    const bounded = readIntakeForm(many);

    expect(result.ok && result.intake.services).toEqual([]);
    expect(bounded.ok && bounded.rows).toEqual({ services: 40, links: 10 });
  });

  it("needs both a label and a link for another link", () => {
    expect(
      errorsOf({ "presence.other_links.0.url": "https://yelp.example" }),
    ).toEqual(["presence.other_links.0.label"]);
  });

  it("refuses a choice that isn't one of the options", () => {
    expect(
      errorsOf({ "business.kind": "constructor", package: "gold" }),
    ).toEqual(["business.kind", "package"]);
  });

  it("cuts a value over its limit and says so", () => {
    const result = readIntakeForm(form({ notes: "x".repeat(10_001) }));

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.state.values.notes).toHaveLength(10_000);
  });
});

describe("intakeToValues", () => {
  it("fills only the client's name and kind into a first intake", () => {
    expect(firstValues(CLIENT)).toEqual({
      "business.name": "Fernbrook Gutters",
      "business.kind": "home_services",
      "business.address.country": "US",
    });
  });

  it("round-trips a full intake through the form unchanged", () => {
    const values = intakeToValues(FULL);
    const rows = rowsFor(FULL, false);
    const data = form(values, rows);

    const result = readIntakeForm(data);

    expect(result.ok && result.intake).toEqual(FULL);
    expect(rows).toEqual({ services: 5, links: 3 });
  });
});

describe("intakeErrorsFrom", () => {
  it("places each API location on the form field it belongs to", () => {
    const errors = intakeErrorsFrom(
      [
        "body.intake.contact.phone.known.value",
        "body.intake.business.address.known.value.street",
        "body.intake.services.2.price.known.value",
        "body.intake.services.1",
        "body.intake.hours.known.value.periods.0.opens",
        "body.intake.presence.other_links.0.url",
        "body.intake.package",
        "body.intake",
      ].map((location) => ({ location, code: "x", message: "y" })),
    );

    expect(Object.keys(errors)).toEqual([
      "contact.phone",
      "business.address.street",
      "services.2.price",
      "services.1.name",
      "hours",
      "presence.other_links.0.url",
      "package",
      "intake",
    ]);
  });
});
