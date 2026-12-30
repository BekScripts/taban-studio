import { describe, expect, it } from "vitest";

import { normalisePhone, readText } from "./forms";

describe("normalisePhone", () => {
  it.each([
    ["(555) 555-0123", "+15555550123"],
    ["555.555.0123", "+15555550123"],
    ["555 555 0123", "+15555550123"],
    ["+44 20 7946 0958", "+442079460958"],
    ["+1 (555) 555-0123", "+15555550123"],
  ])("writes %s as %s", (typed, written) => {
    expect(normalisePhone(typed)).toBe(written);
  });

  it.each([
    "555-0123",
    "15555550123",
    "0044 20 7946 0958",
    "call me",
    "+1 555 x",
  ])("guesses no country code for %s", (typed) => {
    expect(normalisePhone(typed)).toBeUndefined();
  });
});

describe("readText", () => {
  function form(value: string | Blob): FormData {
    const data = new FormData();
    data.set("field", value);
    return data;
  }

  it("trims the value", () => {
    expect(readText(form("  Fernbrook  "), "field", 20)).toEqual({
      value: "Fernbrook",
      tooLong: false,
    });
  });

  it("cuts a value over the limit and says so", () => {
    expect(readText(form("x".repeat(30)), "field", 20)).toEqual({
      value: "x".repeat(20),
      tooLong: true,
    });
  });

  it("reads a missing field or a file as empty", () => {
    expect(readText(new FormData(), "field", 20).value).toBe("");
    expect(readText(form(new Blob(["x"])), "field", 20).value).toBe("");
  });
});
