/**
 * Carrying a version never makes a save too big that would have fitted
 * (#114), and every part of every fixture is small enough to carry it (#140).
 * Whole posts are built from the real forms' markup, and encoded by React's
 * own code for the browser, with JavaScript on and off, and measured against
 * what a server action takes. The posts after an answer with JavaScript off
 * are in `without-scripts.test.tsx`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { PartState } from "./answer.ts";
import { postedOf } from "./answer.ts";
import type { Drawn, Fill, Page } from "./answer-testing.tsx";
import {
  PARTS,
  answersTo,
  fieldsIn,
  opening,
  pageOf,
  post,
} from "./answer-testing.tsx";
import { OPENED_NAME } from "./opened-field.ts";
import {
  DRAWN_MAX_BYTES,
  POST_MAX_BYTES,
  fieldsOf,
  fits,
  postBytes,
  stateBytes,
} from "./post-size.ts";
import { NOTE_MAX } from "./site-editor/schema.ts";
import type { EditorState } from "./site-editor/state.ts";
import { OVERSIZED_PART, SITES, oversized } from "./site-editor/testing.tsx";
import type { StructureState } from "./structure/state.ts";

/** The most any fixture's opened form may post: a quarter of the limit. */
const LARGEST_UNCHANGED = 65_536;

const carried = (controls: readonly Drawn[]) =>
  controls.find(({ name }) => name === OPENED_NAME)?.value;
/** What a form could be measured as, with the version it was drawn with. */
const measured = (state: PartState, { first, controls }: Page) => {
  const value = carried(controls);
  return postBytes(
    state,
    stateBytes(first as object),
    value === undefined ? undefined : { name: OPENED_NAME, value },
  );
};

describe("a post of a form just opened", () => {
  it.each(PARTS)(
    "carries the version of $key of $name, fits however it is filled in, and is never measured as smaller than it is",
    async ({ file, key }) => {
      const { state, text } = opening(file, key);
      const page = await pageOf(state, text);
      const { controls, first } = page;
      const most = measured(state, page);

      expect(first).toEqual(postedOf(state));
      expect(carried(controls)).toBe(text);
      for (const scripts of [true, false]) {
        const unchanged = await post(
          first,
          state,
          fieldsIn(controls, "drawn"),
          scripts,
        );
        const filled = await post(
          first,
          state,
          fieldsIn(controls, "wide"),
          scripts,
        );
        expect(unchanged).toBeLessThanOrEqual(LARGEST_UNCHANGED);
        expect(unchanged).toBeLessThanOrEqual(most.drawn);
        expect(filled).toBeLessThanOrEqual(most.filled);
        expect(most.filled).toBeLessThanOrEqual(POST_MAX_BYTES);
      }
      const names = new Set(controls.map(({ name }) => name));
      for (const own of [
        "site_id",
        "part",
        "base_version_id",
        "intent",
        OPENED_NAME,
      ])
        names.delete(own);
      expect(new Set(fieldsOf(state).map(({ name }) => name))).toEqual(names);
    },
    30_000,
  );

  it.each(PARTS)(
    "still does after a failed save with JavaScript on: $key of $name",
    async ({ file, key }) => {
      const { state, text } = opening(file, key);
      const { controls, first } = await pageOf(state, text);
      for (const fill of ["drawn", "wide"] satisfies Fill[]) {
        const { outage, errors } = answersTo(
          key,
          text,
          fieldsIn(controls, fill),
        );
        for (const answer of [outage, errors]) {
          const after = await pageOf(answer, text);
          expect(carried(after.controls)).toBe(text);
          for (const next of ["drawn", "wide"] satisfies Fill[])
            expect(
              await post(first, answer, fieldsIn(after.controls, next), true),
            ).toBeLessThanOrEqual(
              next === "drawn" && fill === "drawn"
                ? LARGEST_UNCHANGED
                : POST_MAX_BYTES,
            );
        }
      }
    },
    30_000,
  );

  it("is measured with the state twice, as React posts it with JavaScript on", async () => {
    const { state } = opening(SITES[0]?.[1] ?? {}, "business");
    const long = { ...state, status: "s".repeat(10_000) };
    const sizes = async (one: PartState) => {
      const { controls, first } = await pageOf(one);
      const fields = () => fieldsIn(controls, "drawn");
      return [
        await post(first, one, fields(), false),
        await post(first, one, fields(), true),
        postBytes(one).drawn,
      ];
    };
    const [before, after] = [await sizes(state), await sizes(long)];
    const grown = after.map((size, at) => size - (before[at] ?? 0));

    expect(grown[0]).toBeGreaterThanOrEqual(10_000);
    expect(grown[1]).toBeGreaterThanOrEqual(20_000);
    expect(grown[2]).toBeGreaterThanOrEqual(grown[1] ?? 0);
  });

  it("goes without the version when the form could be filled past the limit, and is then as if never given one", async () => {
    const { state, text } = opening(oversized(), OVERSIZED_PART);
    const page = await pageOf(state, text);

    expect(postBytes(state).filled).toBeGreaterThan(POST_MAX_BYTES);
    expect(carried(page.controls)).toBeUndefined();
    expect(page.html).toBe((await pageOf(state)).html);
  });

  it("is never one whose empty fields could be filled past the limit", async () => {
    const fields = (count: number): EditorState => {
      const { state } = opening(SITES[0]?.[1] ?? {}, "business");
      if (!("tree" in state)) throw new Error("not a content form");
      return {
        ...state,
        tree: {
          ...state.tree,
          children: Array.from({ length: count }, (_, index) => ({
            kind: "text",
            path: `f${String(index)}`,
            id: `f${String(index)}`,
            name: `f${String(index)}`,
            error: undefined,
            label: "Field",
            hint: undefined,
            value: "",
            input: "text",
            lines: 8,
            maxLength: 1_000,
            required: false,
          })),
        },
      };
    };
    const { text } = opening(SITES[0]?.[1] ?? {}, "business");

    // Both are small as drawn; only one leaves room for 1,000 wide
    // characters in each field.
    expect(postBytes(fields(100)).drawn).toBeLessThan(DRAWN_MAX_BYTES / 2);
    expect(carried((await pageOf(fields(40), text)).controls)).toBe(text);
    expect(carried((await pageOf(fields(100), text)).controls)).toBeUndefined();
  });

  it("is measured with the state the page was first drawn with, if that is bigger", () => {
    const { state } = opening(SITES[0]?.[1] ?? {}, "look");

    expect(fits(postBytes(state))).toBe(true);
    expect(fits(postBytes(state, DRAWN_MAX_BYTES))).toBe(false);
  });
});

describe("the limits it is measured by", () => {
  it("are the action's own, and the note's", () => {
    const config = readFileSync(
      join(import.meta.dirname, "../../next.config.ts"),
      "utf8",
    );
    const notes = fieldsOf({
      ...(opening(SITES[0]?.[1] ?? {}, "look").state as StructureState),
    });

    expect(config).toContain(
      `bodySizeLimit: "${String(POST_MAX_BYTES / 1024)}kb"`,
    );
    expect(DRAWN_MAX_BYTES).toBe(131_072);
    expect(NOTE_MAX).toBe(200);
    expect(notes.length).toBeGreaterThan(0);
  });
});
