import { describe, expect, it } from "vitest";

import {
  formatDay,
  formatPhone,
  formatTime,
  pageHref,
  quoteHref,
} from "./format.ts";
import { loadSample } from "./testing.tsx";

describe("formatPhone", () => {
  it.each([
    ["+19045550142", "(904) 555-0142"],
    ["+15555550142", "(555) 555-0142"],
    ["+447700900123", "+447700900123"],
    ["+1555555014", "+1555555014"],
  ])("shows %s as %s", (stored, shown) => {
    expect(formatPhone(stored)).toBe(shown);
  });
});

describe("formatTime", () => {
  it.each([
    ["00:00", "12:00 AM"],
    ["08:00", "8:00 AM"],
    ["12:00", "12:00 PM"],
    ["13:05", "1:05 PM"],
    ["23:30", "11:30 PM"],
  ])("shows %s as %s", (stored, shown) => {
    expect(formatTime(stored)).toBe(shown);
  });
});

describe("formatDay", () => {
  const periods = [
    { day: "mon", opens: "08:00", closes: "12:00" },
    { day: "mon", opens: "13:00", closes: "17:00" },
    { day: "sat", opens: "22:00", closes: "06:00" },
  ] as const;

  it("gives a split day one line per period, in order", () => {
    expect(formatDay(periods, "mon")).toEqual([
      "8:00 AM – 12:00 PM",
      "1:00 PM – 5:00 PM",
    ]);
  });

  it("shows overnight hours as stored", () => {
    expect(formatDay(periods, "sat")).toEqual(["10:00 PM – 6:00 AM"]);
  });

  it("shows a day with no period as closed", () => {
    expect(formatDay(periods, "sun")).toEqual(["Closed"]);
  });
});

describe("pageHref", () => {
  it("links the home page as / and others as folders", () => {
    expect(pageHref("")).toBe("/");
    expect(pageHref("contact")).toBe("/contact/");
  });
});

describe("quoteHref", () => {
  it("links to the quote form on another page", () => {
    const site = loadSample("full");

    expect(quoteHref(site, site.pages[0])).toBe("/contact/#quote");
  });

  it("links to the quote form on the same page by its id", () => {
    const site = loadSample("full");

    expect(quoteHref(site, site.pages[1] ?? site.pages[0])).toBe("#quote");
  });

  it("falls back to #quote when the site has no quote form", () => {
    const site = loadSample("minimal");

    expect(quoteHref(site, site.pages[0])).toBe("#quote");
  });

  it("skips a hidden quote form", () => {
    const site = loadSample("full");
    for (const page of site.pages) {
      for (const section of page.sections) {
        if (section.type === "quote_form") section.hidden = true;
      }
    }

    expect(quoteHref(site, site.pages[0])).toBe("#quote");
  });
});
