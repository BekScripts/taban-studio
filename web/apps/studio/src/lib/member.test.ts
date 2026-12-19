import { describe, expect, it, vi } from "vitest";

const redirects: string[] = [];
let calledApi = false;

vi.mock("next/navigation", () => ({
  redirect: (to: string): never => {
    redirects.push(to);
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock("next/headers", () => ({
  cookies: () => Promise.resolve({ getAll: () => [], has: () => false }),
  headers: () => Promise.resolve(new Headers({ "x-solise-path": "/clients" })),
}));
vi.mock("@solise/services", () => ({
  createServices: () => {
    calledApi = true;
    return { getMe: () => Promise.reject(new Error("must not be called")) };
  },
}));

const { requireMember } = await import("./member");

describe("requireMember", () => {
  it("redirects to sign in, renders nothing and asks nobody, with no session", async () => {
    await expect(requireMember()).rejects.toThrow(
      "redirect /login?next=%2Fclients",
    );

    expect(redirects).toEqual(["/login?next=%2Fclients"]);
    expect(calledApi).toBe(false);
  });
});
