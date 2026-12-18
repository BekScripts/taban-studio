import { describe, expect, it } from "vitest";

import { safeNext } from "./safe-next";

describe("safeNext", () => {
  it.each([
    ["/", "/"],
    ["/clients", "/clients"],
    ["/clients/42?tab=site", "/clients/42?tab=site"],
    [
      "/clients?next=//not-a-path-so-fine",
      "/clients?next=//not-a-path-so-fine",
    ],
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
    // Normalising any of these would produce //evil.example, another site.
    ["a dot then two slashes", "/.//evil.example"],
    ["two dots then two slashes", "/..//evil.example"],
    ["a folder, dots, then two slashes", "/x/..//evil.example"],
    ["an encoded dot then two slashes", "/%2e//evil.example"],
    ["mixed dots then two slashes", "/.%2e//evil.example"],
    ["a dot, two slashes and user info", "/.//@evil.example"],
    ["out of the login page", "/login/..//evil.example"],
    ["upper-case encoded dots", "/%2E%2E//evil.example"],
    ["two slashes later in the path", "/clients//evil.example"],
    ["a single dot segment", "/a/./b"],
    ["a double dot segment", "/a/../b"],
    ["an encoded dot segment", "/a/%2e/b"],
    ["a trailing dot segment", "/a/.."],
    ["dot segments climbing out", "/../../evil"],
    ["the login page", "/login"],
    ["the login page with a query", "/login?next=/"],
    ["a sign-in route", "/auth/sign-in"],
    ["the refresh route", "/auth/refresh?next=/"],
  ])("answers / for %s", (_name, raw) => {
    expect(safeNext(raw)).toBe("/");
  });
});
