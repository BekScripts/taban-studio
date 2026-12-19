import { beforeEach, describe, expect, it, vi } from "vitest";

const redirects: string[] = [];

vi.mock("next/navigation", () => ({
  redirect: (to: string): never => {
    redirects.push(to);
    throw new Error(`redirect ${to}`);
  },
}));

const { settle } = await import("./respond");

beforeEach(() => {
  redirects.length = 0;
});

describe("settle", () => {
  it("sends an expired session to refresh once", () => {
    expect(() =>
      settle({ kind: "session-expired" }, "/clients?x=1", false),
    ).toThrow();

    expect(redirects).toEqual(["/auth/refresh?next=%2Fclients%3Fx%3D1"]);
  });

  it("sends a second expiry right after a refresh to sign in, not round again", () => {
    expect(() => settle({ kind: "session-expired" }, "/", true)).toThrow();

    expect(redirects).toEqual(["/login?ended=1&next=%2F"]);
  });

  it("sends a refused token to sign in", () => {
    expect(() => settle({ kind: "sign-in" }, "/clients", false)).toThrow();

    expect(redirects).toEqual(["/login?ended=1&next=%2Fclients"]);
  });

  it("sends someone not on the team to the not-on-team page", () => {
    expect(() => settle({ kind: "not-on-team" }, "/", false)).toThrow();

    expect(redirects).toEqual(["/not-on-team"]);
  });

  it("never puts an outside address in the way back", () => {
    expect(() =>
      settle({ kind: "sign-in" }, "//evil.example", false),
    ).toThrow();

    expect(redirects).toEqual(["/login?ended=1&next=%2F"]);
  });

  it.each([
    { kind: "unavailable", requestId: "r1" },
    { kind: "internal", requestId: "r2" },
    { kind: "api-unreachable" },
  ] as const)(
    "hands $kind back for the page to show, never signing out",
    (failure) => {
      expect(settle(failure, "/", false)).toEqual(failure);
      expect(redirects).toEqual([]);
    },
  );
});
