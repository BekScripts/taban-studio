import { describe, expect, it } from "vitest";

import {
  indexPlaceholders,
  isPlaceholder,
  placeholderLocations,
  UnpublishablePlaceholderError,
} from "./placeholders.ts";
import { loadSample } from "./testing.tsx";

describe("placeholderLocations", () => {
  it("finds the full sample's placeholders where solise-domain does", () => {
    expect(placeholderLocations(loadSample("full"))).toEqual([
      {
        location: "business.service_areas[2]",
        note: "Owner to confirm the third service area",
      },
      {
        location: "business.hours.note",
        note: "Owner to confirm whether emergency call-outs run 24/7",
      },
      {
        location: "pages[1].sections[3].items[1].answer",
        note: "Owner to confirm years in business",
      },
      {
        location: "pages[1].sections[5].groups[0].items[1].price",
        note: "Owner to confirm the price of a drain survey",
      },
      {
        location: "pages[1].sections[6].members[1].bio",
        note: "Owner to supply a line about Bo",
      },
      {
        location: "pages[1].sections[7].text",
        note: "Owner to supply a line about the van tour",
      },
      {
        location: "pages[1].sections[8].pairs[1].caption",
        note: "Owner to describe the second job",
      },
    ]);
  });

  it("finds none in the minimal sample", () => {
    expect(placeholderLocations(loadSample("minimal"))).toEqual([]);
  });
});

describe("indexPlaceholders", () => {
  it("maps each placeholder object to its location", () => {
    const site = loadSample("full");
    const hours = site.business.hours;
    if (isPlaceholder(hours) || !isPlaceholder(hours.note)) {
      throw new Error("the full sample's hours note should be a placeholder");
    }

    const index = indexPlaceholders(site);

    expect(index.get(hours.note)).toBe("business.hours.note");
  });
});

describe("isPlaceholder", () => {
  it.each([
    [{ placeholder: true, note: "x" }, true],
    [{ placeholder: false, note: "x" }, false],
    ["text", false],
    [null, false],
  ])("tells %j apart", (value, expected) => {
    expect(isPlaceholder(value)).toBe(expected);
  });
});

describe("UnpublishablePlaceholderError", () => {
  it("names the location and the note", () => {
    const error = new UnpublishablePlaceholderError("business.phone", "Owner");

    expect(error.message).toBe(
      "Cannot publish: business.phone is a placeholder (Owner)",
    );
    expect(error.location).toBe("business.phone");
  });
});
