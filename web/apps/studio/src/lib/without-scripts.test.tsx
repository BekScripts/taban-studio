/**
 * An answer with JavaScript off carries its drawing only if the next post is
 * sure to fit, and draws the same form as the whole answer would (#140,
 * `pack.ts`). For every part of every fixture and every kind of answer, from
 * the real forms, with React's own encoding.
 */
import { describe, expect, it } from "vitest";

import type { PartState } from "./answer.ts";
import { postedOf } from "./answer.ts";
import type { Drawn, Fill, Page } from "./answer-testing.tsx";
import {
  KINDS,
  PARTS,
  answersTo,
  fieldsIn,
  opening,
  pageOf,
  post,
} from "./answer-testing.tsx";
import { OPENED_NAME } from "./opened-field.ts";
import { withoutScripts } from "./pack.ts";
import { POST_MAX_BYTES, postBytes, stateBytes } from "./post-size.ts";
import {
  OVERSIZED_PART,
  SITES,
  dom,
  oversized,
} from "./site-editor/testing.tsx";

const carried = (controls: readonly Drawn[]) =>
  controls.find(({ name }) => name === OPENED_NAME)?.value;
/** A form's markup without the version it carries, which has its own rule. */
const without = (html: string) =>
  html.replace(/<input type="hidden" name="opened_version"[^>]*>/, "");
/** What a form could be measured as, with the version it was drawn with. */
const measured = (state: PartState, { first, controls }: Page) => {
  const value = carried(controls);
  return postBytes(
    state,
    stateBytes(first as object),
    value === undefined ? undefined : { name: OPENED_NAME, value },
  );
};

describe("an answer with JavaScript off", () => {
  it.each(PARTS)(
    "about $key of $name draws the same form, and its next post fits however it is filled in, or says the typing is lost",
    async ({ name, file, key }) => {
      const { state, text } = opening(file, key);
      const { controls } = await pageOf(state, text);
      for (const fill of ["drawn", "wide", "control"] satisfies Fill[]) {
        const answers = answersTo(key, text, fieldsIn(controls, fill));
        for (const kind of KINDS) {
          const what = `${kind}, ${fill}`;
          const answer = answers[kind];
          const short = withoutScripts(answer);
          const drawn = await pageOf(state, text, short);
          const page = { ...drawn, controls: drawn.controls };
          expect(page.first).toEqual(short);

          // Only control characters, which nobody types, are ever too many.
          const fitting =
            fill !== "control" ||
            !name.includes("quillfeather") ||
            key !== "page:menu";
          expect([what, short.drawing !== undefined]).toEqual([what, fitting]);
          if (!fitting) {
            expect(page.controls).toEqual([]);
            expect(page.html).toContain("what you typed couldn&#x27;t be kept");
            continue;
          }
          expect(without(page.html)).toBe(
            without((await pageOf(answer, text)).html),
          );

          const most = measured(answer, page);
          for (const next of ["drawn", "wide"] satisfies Fill[])
            for (const scripts of [false, true]) {
              const bytes = await post(
                page.first,
                short,
                fieldsIn(page.controls, next),
                scripts,
              );
              const limit = next === "drawn" ? most.drawn : most.filled;
              expect([what, bytes <= limit]).toEqual([what, true]);
              expect([what, bytes <= POST_MAX_BYTES]).toEqual([what, true]);
            }
          // The version too, unless the fields were all but full.
          if (fill !== "drawn") continue;
          expect(carried(page.controls)).toBe(text);
          // From the answer itself: a page can't load one in an outage.
          if (kind !== "outage") continue;
          const down = await pageOf(state, undefined, short);
          expect(carried(down.controls)).toBe(text);
        }
      }
    },
    30_000,
  );

  /** The made-up page too big to be kept, and an answer about it. */
  async function tooBig() {
    const { state, text } = opening(oversized(), OVERSIZED_PART);
    const { controls } = await pageOf(state);
    const form = fieldsIn(controls, "drawn");
    form.set("pages[1].nav_label", "Typed label");
    return { state, answers: answersTo(OVERSIZED_PART, text, form) };
  }

  it("too big to be kept holds none of the drawing, and shows no form, no typed text and no stored value", async () => {
    const { state, answers } = await tooBig();
    for (const kind of KINDS) {
      const short = withoutScripts(answers[kind]);
      expect(short).toStrictEqual({
        ...postedOf(answers[kind]),
        answered: true,
      });

      const { html } = await pageOf(state, undefined, short);
      const { body } = dom(html);
      expect(body.querySelector("form, input, select, textarea")).toBeNull();
      expect(body.textContent).toContain(
        "Nothing was saved, and what you typed couldn't be kept.",
      );
      expect(html).not.toMatch(/Typed label|Dish 1|A fictional dish/);
    }
  });

  it("is dropped at the limit, not before it", () => {
    const { state } = opening(SITES[0]?.[1] ?? {}, "business");
    const room = (length: number) => {
      const answer = { ...state, elsewhere: ["e".repeat(length)] };
      const short = withoutScripts(answer);
      return {
        kept: short.drawing !== undefined,
        filled: postBytes(answer, stateBytes(short)).filled,
      };
    };
    let [low, high] = [0, POST_MAX_BYTES];
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2);
      if (room(middle).kept) low = middle;
      else high = middle;
    }
    expect(room(low).filled).toBe(POST_MAX_BYTES);
    expect(room(high).kept).toBe(false);
  });
});
