/**
 * A drawing in its packed form, and the decoder (`pack.ts`, #140). What the
 * forms draw from it, and how big a post gets, is in `post-size.test.tsx`.
 */
import { describe, expect, it } from "vitest";

import type { PartState } from "./answer.ts";
import { drawingOf } from "./answer.ts";
import type { Fill } from "./answer-testing.tsx";
import {
  KINDS,
  PARTS,
  answersTo,
  fieldsIn,
  opening,
  pageOf,
} from "./answer-testing.tsx";
import { pack, unpack, withoutScripts } from "./pack.ts";
import { POST_MAX_BYTES } from "./post-size.ts";
import { site } from "./site-editor/testing.tsx";

const { state } = opening(site("examples/full.json"), "business");
const DRAWING = drawingOf(state);

/** As `pack.ts` has it, written again here so that the format can't drift. */
function checksum(text: string): number {
  let sum = 0x811c9dc5;
  for (const unit of Array.from({ length: text.length }, (_, at) =>
    text.charCodeAt(at),
  ))
    sum = Math.imul(sum ^ unit, 0x01000193) >>> 0;
  return sum;
}

/** A hostile packed form whose checksum is right. */
function signed(shapes: unknown, shared: unknown, root: unknown): unknown {
  const text = JSON.stringify([shapes, shared, root]);
  return ["drawing/1", checksum(text), shapes, shared, root];
}

/** The same numbers every run, so a failure can be found again. */
function random(seed: number): (below: number) => number {
  let at = seed;
  return (below) => {
    at = (Math.imul(at, 1_103_515_245) + 12_345) & 0x7fffffff;
    return Math.floor((at / 0x80000000) * below);
  };
}

describe("a packed drawing", () => {
  it.each(PARTS)(
    "comes back exactly, for every answer about $key of $name",
    async ({ file, key }) => {
      const { state, text } = opening(file, key);
      const { controls } = await pageOf(state, text);
      for (const fill of ["drawn", "wide", "control"] satisfies Fill[]) {
        const answers = answersTo(key, text, fieldsIn(controls, fill));
        for (const kind of KINDS) {
          const drawing = drawingOf(answers[kind]);
          const packed = pack(drawing);
          const travelled: unknown = JSON.parse(JSON.stringify(packed));

          expect(travelled).toStrictEqual(packed);
          expect(unpack(travelled)).toStrictEqual(drawing);
          expect(JSON.stringify(pack(structuredClone(drawing)))).toBe(
            JSON.stringify(packed),
          );
        }
      }
    },
  );

  it("starts with its format, and keeps undefined, null, empty and repeated values apart", () => {
    const odd = {
      label: "",
      errors: [],
      elsewhere: ["repeated text", "repeated text", "$1", "[0]"],
      tree: {
        kind: "group",
        children: [
          { hint: undefined, a: "a longer value", b: [] },
          { a: "a longer value", b: [] },
          { hint: null, a: "a longer value", b: [[]] },
          [undefined, null, 0, -1, 1.5, true, false, ""],
        ],
      },
      jump: [{ __proto__: null, constructor: "own" }],
    } as never;
    const packed = pack(odd);

    expect(packed[0]).toBe("drawing/1");
    expect(packed[1]).toBe(checksum(JSON.stringify(packed.slice(2))));
    const [back, whole] = [unpack(packed), odd as object];
    expect(JSON.stringify(back)).toBe(JSON.stringify(whole));
    expect((back as never as { tree: unknown }).tree).toStrictEqual(
      (whole as { tree: unknown }).tree,
    );
  });

  it("is a fraction of the drawing's size", () => {
    const { state } = opening(site("lumenpetal-nail-studio"), "page:");
    const size = (value: unknown) => JSON.stringify(value).length;
    expect(size(pack(drawingOf(state)))).toBeLessThan(
      size(drawingOf(state)) / 2,
    );
  });
});

describe("unpacking", () => {
  const packed = pack(DRAWING);
  const [format, sum, shapes, shared, root] = packed;

  it.each<[string, unknown]>([
    ["nothing", undefined],
    ["null", null],
    ["text", JSON.stringify(packed)],
    ["an object", Object.fromEntries(packed.entries())],
    ["an empty list", []],
    ["a drawing that isn't packed", DRAWING],
    ["a part missing", packed.slice(0, 4)],
    ["a part too many", [...packed, 0]],
    ["no format", [undefined, sum, shapes, shared, root]],
    ["another format", ["drawing/2", sum, shapes, shared, root]],
    ["another checksum", [format, sum + 1, shapes, shared, root]],
    ["shapes that aren't lists", signed(["label"], [], [1, "a"])],
    ["shapes that aren't names", signed([[1]], [], [1, "a"])],
    ["a name twice", signed([["label", "label"]], [], [1, "a", "b"])],
    ["shared values that aren't a list", signed([], "abc", [-1])],
    ["a shape that isn't there", signed([], [], [3, "a"])],
    ["a shape with too few values", signed([["label", "x"]], [], [1, "a"])],
    ["a shape between two", signed([["label"]], [], [1.5, "a"])],
    ["a shared value that isn't there", signed([], [], [-1])],
    ["a shared value between two", signed([], ["a", "b"], [-1.5])],
    ["a shared value using itself", signed([], [[0, [-1]]], [-1])],
    ["a shared value using a later one", signed([], [[-2], "a"], [-1])],
    ["a shared value with more beside it", signed([], ["a"], [-1, "b"])],
    ["a list with no kind", signed([], [], ["a", "b"])],
    ["an object as it is", signed([], [], { label: "a" })],
    ["a list that isn't a drawing", signed([], [], [0, "a"])],
    ["text that isn't a drawing", signed([], [], "a")],
    ["a drawing with nothing to draw", signed([["label"]], [], [1, "a"])],
    [
      "a drawing of an unknown kind",
      signed(
        [["label", "errors", "elsewhere", "view"], ["kind"]],
        [],
        [1, "a", [0], [0], [2, "x"]],
      ),
    ],
    [
      "text longer than any post",
      signed([], [], "a".repeat(POST_MAX_BYTES + 1)),
    ],
    [
      "a few values that unpack to billions",
      signed(
        [],
        Array.from({ length: 40 }, (_, at) =>
          at === 0 ? "a long enough text" : [0, [-at], [-at]],
        ),
        [-40],
      ),
    ],
    [
      "lists nested without end",
      JSON.parse(`${"[0,".repeat(5_000)}0${"]".repeat(5_000)}`),
    ],
    [
      "a list that can't be read",
      new Proxy([], {
        get: () => {
          throw new Error("unreadable");
        },
      }),
    ],
  ])("gives no drawing for %s, and doesn't throw", (_, wrong) => {
    expect(unpack(wrong)).toBeUndefined();
  });

  it("gives no drawing for a list inside itself", () => {
    const loop: unknown[] = [0];
    loop.push(loop);
    expect(unpack(["drawing/1", 0, [], [], loop])).toBeUndefined();
  });

  it("gives no drawing for a packed one cut short anywhere", () => {
    const text = JSON.stringify(packed);
    const pick = random(1);
    for (let run = 0; run < 300; run++) {
      const cut = text.slice(0, pick(text.length));
      // As cut, and closed again as a list, if that can be read at all.
      for (const one of [
        cut,
        `${cut}]`,
        `${cut}"]`,
        `${cut}"]]]`,
        `${cut}]]]`,
      ]) {
        let value: unknown = one;
        try {
          value = JSON.parse(one);
        } catch {
          // Still a hostile value: the text itself.
        }
        expect(unpack(value)).toBeUndefined();
      }
    }
  });

  it("gives no drawing for a packed one changed anywhere", () => {
    const pick = random(2);
    const other = [null, true, -1, 0, 1, 99, "", "changed", [], [0], [-1], {}];
    for (let run = 0; run < 2_000; run++) {
      const copy = JSON.parse(JSON.stringify(packed)) as unknown[];
      let list = copy;
      for (;;) {
        const inside = list.filter(
          (one): one is unknown[] => Array.isArray(one) && one.length > 0,
        );
        const next = inside[pick(inside.length)];
        if (next === undefined || pick(4) === 0) break;
        list = next;
      }
      const at = pick(list.length);
      const before = JSON.stringify(copy);
      const how = pick(3);
      if (how === 0) list.splice(at, 1);
      else if (how === 1) list.splice(at, 0, other[pick(other.length)]);
      else list[at] = other[pick(other.length)];
      if (JSON.stringify(copy) === before) continue;
      expect([run, unpack(copy)]).toEqual([run, undefined]);
    }
  });

  it("never throws on random values, even with the right format and checksum", () => {
    const pick = random(3);
    const make = (depth: number): unknown => {
      const kind = pick(depth > 5 ? 6 : 9);
      if (kind < 6)
        return [null, true, pick(9) - 4, "label", "", pick(9) / 2][kind];
      if (kind === 8) return { label: make(depth + 1) };
      return Array.from({ length: pick(5) }, () => make(depth + 1));
    };
    for (let run = 0; run < 5_000; run++) {
      const [a, b, c] = [make(0), make(0), make(0)];
      for (const one of [a, ["drawing/1", a, b, c, a], signed(a, b, c)])
        expect([run, unpack(one)]).toEqual([run, undefined]);
    }
  });
});

describe("the size of a packed drawing", () => {
  /** A whole, well-formed drawing whose packed text takes this many bytes. */
  function sized(letter: string, bytes: number): unknown {
    const labelled = (label: string) => pack({ ...DRAWING, label });
    const size = (value: readonly unknown[]) =>
      Buffer.byteLength(JSON.stringify(value.slice(2)));
    const left = bytes - size(labelled(""));
    const each = Buffer.byteLength(letter);
    const packed = labelled(
      letter.repeat(Math.floor(left / each)) + "a".repeat(left % each),
    );
    expect(size(packed)).toBe(bytes);
    return packed;
  }

  it.each(["a", "\u4e00"])("is at most a post's, in bytes of %s", (letter) => {
    expect(unpack(sized(letter, POST_MAX_BYTES))).toBeDefined();
    expect(unpack(sized(letter, POST_MAX_BYTES + 1))).toBeUndefined();
  });
});

describe("an answer with JavaScript off", () => {
  it("to a save that worked carries no drawing and no version", () => {
    const saved: PartState = { ...state, opened: "a version", saved: 7 };
    expect(withoutScripts(saved)).toStrictEqual({
      part: "business",
      base: state.base,
      saved: 7,
      answered: true,
    });
  });
});
