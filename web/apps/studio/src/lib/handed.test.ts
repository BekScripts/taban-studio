/**
 * The drawing an action leaves for its page (`handed.ts`), with `headers()`
 * stood in for. That Next.js really gives the action and the page one object
 * is for the built server to show: see `server.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Drawing } from "./answer.ts";
import { handDrawing, takeDrawing } from "./handed.ts";

const request = vi.hoisted(() => ({ current: new Headers() }));
vi.mock("next/headers", () => ({
  headers: () => Promise.resolve(request.current),
}));

const posted = () =>
  new Headers({ "content-type": "multipart/form-data; boundary=x" });

const DRAWING: Drawing = {
  label: "Business",
  errors: [],
  elsewhere: ["typed"],
  tree: {
    kind: "group",
    path: "business",
    id: "f-business",
    error: undefined,
    legend: "Business",
    hint: undefined,
    tag: undefined,
    children: [],
  },
  jump: [],
};
const OWNER = { member: "member-a", site: "site-a", part: "business" };
const ENTRY = { ...OWNER, base: "version-a", drawing: DRAWING };

beforeEach(() => {
  request.current = posted();
});

describe("a drawing left for the page of the same request", () => {
  it("is given to the same member, site and part, with its version and nothing more", async () => {
    await handDrawing({ ...ENTRY, token: "sentinel" } as typeof ENTRY);

    expect(await takeDrawing(OWNER)).toEqual({
      base: "version-a",
      drawing: DRAWING,
    });
  });

  it.each([
    ["member", { member: "member-b" }],
    ["member, when the page couldn't ask who it is", { member: null }],
    ["site", { site: "site-b" }],
    ["part", { part: "media" }],
    ["part, when the page has none", { part: undefined }],
  ])("isn't given to another %s, and is gone after", async (_, other) => {
    await handDrawing(ENTRY);

    expect(await takeDrawing({ ...OWNER, ...other })).toBeUndefined();
    expect(await takeDrawing(OWNER)).toBeUndefined();
  });

  it("can be taken once", async () => {
    await handDrawing(ENTRY);

    expect(await takeDrawing(OWNER)).toBeDefined();
    expect(await takeDrawing(OWNER)).toBeUndefined();
  });

  it("made while the API was down is only for a page that couldn't ask who it is either", async () => {
    await handDrawing({ ...ENTRY, member: null });
    expect(await takeDrawing({ ...OWNER, member: null })).toBeDefined();

    await handDrawing({ ...ENTRY, member: null });
    expect(await takeDrawing(OWNER)).toBeUndefined();
  });

  it("isn't there for another request, or a plain visit, even one sharing its headers", async () => {
    await handDrawing(ENTRY);
    const mine = request.current;
    request.current = posted();
    expect(await takeDrawing(OWNER)).toBeUndefined();

    request.current = mine;
    mine.delete("content-type");
    expect(await takeDrawing(OWNER)).toBeUndefined();
  });

  it("is lost, and never another's, if two requests ever shared their headers", async () => {
    const other = { member: "member-b", site: "site-b", part: "media" };
    await handDrawing(ENTRY);
    await handDrawing({ ...ENTRY, ...other });

    expect(await takeDrawing(OWNER)).toBeUndefined();
    expect(await takeDrawing(other)).toBeUndefined();
  });
});
