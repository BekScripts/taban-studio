import { describe, expect, it } from "vitest";

import { safeNext } from "./safe-next";

describe("safeNext", () => {
  it.each([
    ["/", "/"],
    ["/clients", "/clients"],
    ["/clients/42?tab=site", "/clients/42?tab=site"],
    ["/a/./b/../c", "/a/c"],
    // Dot segments can't climb out of the app's own origin.
    ["/../../evil", "/evil"],
  ])("keeps the path inside the app %s", (raw, kept) => {
    expect(safeNext(raw)).toBe(kept);
  });

  it.each([
    ["nothing", undefined],
    ["null", null],
    ["empty", ""],
    ["absolute", "https://evil.example/"],
    ["absolute http", "http://evil.example"],
    ["scheme-relative", "//evil.example"],
    ["scheme-relative with path", "//evil.example/clients"],
    ["backslash", "/\\evil.example"],
    ["two backslashes", "\\\\evil.example"],
    ["backslash inside", "/clients\\..\\..\\evil"],
    ["javascript", "javascript:alert(1)"],
    ["data", "data:text/html,hi"],
    ["relative", "clients"],
    ["encoded slash", "/%2F%2Fevil.example"],
    ["encoded slash lower case", "/%2f%2fevil.example"],
    ["encoded backslash", "/%5Cevil.example"],
    ["encoded null", "/clients%00"],
    ["tab inside", "/\t/evil.example"],
    ["newline inside", "/\n/evil.example"],
    ["space", "/clients /x"],
    ["non-ASCII", "/clientś"],
    ["fragment", "/clients#top"],
    ["too long", `/${"a".repeat(2048)}`],
    ["the login page", "/login"],
    ["the login page with a query", "/login?next=/"],
    ["a sign-in route", "/auth/sign-in"],
    ["the refresh route", "/auth/refresh?next=/"],
  ])("answers / for %s", (_name, raw) => {
    expect(safeNext(raw)).toBe("/");
  });
});
