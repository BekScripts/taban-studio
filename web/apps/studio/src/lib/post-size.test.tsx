/**
 * Carrying a version never makes a save too big that would have fitted
 * (#114), and every part of every fixture is small enough to carry it (#140).
 * Whole posts are built from the real forms' markup, and encoded by
 * React's own code for the browser, with JavaScript on and off, and measured
 * against what a server action takes.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SiteEditorForm } from "../components/site-editor/site-editor-form.tsx";
import { StructureForm } from "../components/structure/structure-form.tsx";

import type { Handed, PartAnswer, PartState, Posted } from "./answer.ts";
import { calledWithScripts, drawingOf, postedOf } from "./answer.ts";
import { contentAsSent, structureAsSent } from "./as-sent.ts";
import { isUnkept } from "./forms.ts";
import { OPENED_NAME } from "./opened-field.ts";
import { openedText } from "./opened.ts";
import {
  DRAWN_MAX_BYTES,
  POST_MAX_BYTES,
  fieldsOf,
  fits,
  postBytes,
  stateBytes,
} from "./post-size.ts";
import type { JsonObject } from "./site-editor/schema.ts";
import { NOTE_MAX } from "./site-editor/schema.ts";
import type { EditorState } from "./site-editor/state.ts";
import { openState, partFor, partsFor } from "./site-editor/state.ts";
import {
  OVERSIZED_PART,
  SITES,
  dom,
  oversized,
} from "./site-editor/testing.tsx";
import type { StructureState } from "./structure/state.ts";
import {
  openStructure,
  structurePartFor,
  structureParts,
} from "./structure/state.ts";
import { VERSION } from "./structure/testing.tsx";

const SITE_ID = "0b6a2f1e-9c3d-4e5f-8a7b-6c5d4e3f2a1b";
/** The most any fixture may post unchanged: a quarter of the limit. */
const LARGEST_UNCHANGED = 65_536;
/** Three bytes in UTF-8 for one unit of `maxLength`: the most there is. */
const WIDEST = "日";

const { encodeReply } = createRequire(import.meta.url)(
  "next/dist/compiled/react-server-dom-webpack/client.node",
) as { encodeReply: (value: unknown) => Promise<string | FormData> };

const PARTS = SITES.flatMap(([name, file]) =>
  [...partsFor(file), ...structureParts(file)].map(({ key }) => ({
    name,
    key,
    file,
  })),
);

function opening(file: JsonObject, key: string) {
  const from = { siteId: SITE_ID, versionId: VERSION, part: key };
  const content = partFor(file, key);
  const structure = structurePartFor(file, key);
  const text = openedText(from, file);
  if (text === undefined) throw new Error("nothing to carry");
  if (content !== undefined)
    return { text, state: openState(file, content, VERSION) };
  if (structure === undefined) throw new Error(`no part ${key}`);
  return { text, state: openStructure(file, structure, VERSION) };
}

/** A part's real form, as the server draws it, and the state React posts. */
function drawnFrom(
  initial: PartState,
  opened?: string,
  handed?: Handed,
): {
  readonly html: string;
  readonly controls: readonly Drawn[];
  readonly first: Posted;
} {
  let first: unknown;
  const action = () => Promise.resolve(initial);
  // React binds the state it writes into the page to the action.
  action.bind = (_: unknown, state: unknown) => {
    first = state;
    return () => undefined;
  };
  const shared = {
    action,
    siteId: SITE_ID,
    newestHref: "/",
    postTo: "/",
    opened,
    handed,
  };
  // A short state has no form of its own: the part says which draws it.
  const html = renderToStaticMarkup(
    /^(look|action|sections:)/.test(initial.part) ? (
      <StructureForm
        {...shared}
        initial={initial as StructureState}
        actionHref="/"
      />
    ) : (
      <SiteEditorForm {...shared} initial={initial as EditorState} />
    ),
  );
  return { html, controls: controlsIn(html), first: first as Posted };
}

const markup = (state: PartState, opened?: string) =>
  drawnFrom(state, opened).html;

/** A named control, as plain data: a parsed page for each post adds up. */
interface Drawn {
  readonly name: string;
  readonly type: string;
  readonly value: string;
  readonly checked: boolean;
  readonly options: readonly string[];
  readonly most: number;
}

function controlsIn(html: string): readonly Drawn[] {
  const document = dom(html);
  const controls = [
    ...document.querySelectorAll<
      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
    >("input[name], select[name], textarea[name]"),
  ].map((control) => ({
    name: control.name,
    type: control.type,
    value: control.value,
    checked: "checked" in control && control.checked,
    options:
      "options" in control
        ? [...control.options].map(({ value }) => value)
        : [],
    most: Number(control.getAttribute("maxlength")),
  }));
  document.defaultView?.close();
  return controls;
}

/** What a form posts: as drawn, or with every field at its most. */
function fieldsIn(controls: readonly Drawn[], filled: boolean): FormData {
  const form = new FormData();
  const longest = (values: readonly string[]) =>
    values.reduce((a, b) => (b.length > a.length ? b : a), "");
  const radios = new Map<string, string[]>();
  for (const { name, type, value, checked, options, most } of controls) {
    if (type === "radio") {
      const values = radios.get(name) ?? [];
      if (filled || checked) values.push(value);
      radios.set(name, values);
    } else if (type === "checkbox") {
      if (filled || checked) form.append(name, "on");
    } else if (!filled || type === "hidden") {
      form.append(name, value.replaceAll(/\r?\n/g, "\r\n"));
    } else if (type === "select-one") {
      form.append(name, longest(options));
    } else {
      if (!(most > 0)) throw new Error(`${name} has no limit`);
      form.append(name, WIDEST.repeat(most));
    }
  }
  for (const [name, values] of radios)
    if (values.length > 0) form.append(name, longest(values));
  // The longest button, and a conflict's version, which come and go.
  form.append("intent", `remove:${"x".repeat(200)}`);
  form.append("overwrite_base", VERSION);
  return form;
}

async function size(body: FormData): Promise<number> {
  return (await new Response(body).arrayBuffer()).byteLength;
}

/**
 * The bytes of a whole post. `first` is the state in the hidden fields the
 * server drew for React, which a browser posts with JavaScript on or off.
 * With it on, `newest` goes through what the page's script does to a post.
 */
async function post(
  first: Posted,
  newest: PartAnswer,
  fields: FormData,
  scripts: boolean,
): Promise<number> {
  const body = new FormData();
  body.append("$ACTION_REF_1", "");
  body.append("$ACTION_1:0", `{"id":"${"0".repeat(42)}","bound":"$@1"}`);
  const bound = await encodeReply([first]);
  if (typeof bound !== "string") throw new Error("expected text");
  body.append("$ACTION_1:1", bound);
  body.append("$ACTION_KEY", `k${"0".repeat(32)}`);
  for (const [name, value] of fields) body.append(name, value);
  if (!scripts) return size(body);
  let sent: unknown[] = [];
  await calledWithScripts((...args) => {
    sent = args;
    return Promise.resolve(newest);
  })(newest, body);
  const reply = await encodeReply(sent);
  if (typeof reply === "string") throw new Error("expected a form");
  return size(reply);
}

/** The answer to a post of `form` when the API was down. */
function failed(key: string, text: string, form: FormData): PartState {
  form.set("site_id", SITE_ID);
  form.set(OPENED_NAME, text);
  const sent = { form, path: `/sites/${SITE_ID}` };
  const failure = { kind: "unavailable", requestId: SITE_ID } as const;
  const answer = /^(business|media|page:)/.test(key)
    ? contentAsSent(sent, failure)
    : structureAsSent(sent, failure);
  if (isUnkept(answer)) throw new Error("no form");
  return answer;
}

const carries = (html: string) => html.includes(`name="${OPENED_NAME}"`);

describe("a post", () => {
  it.each(PARTS)(
    "carries the version of $key of $name, and fits however it is filled in",
    async ({ file, key }) => {
      const { state, text } = opening(file, key);
      const { controls, first } = drawnFrom(state, text);

      for (const scripts of [true, false]) {
        const drawn = fieldsIn(controls, false);
        const filled = fieldsIn(controls, true);
        expect([drawn, filled].map((one) => one.get(OPENED_NAME))).toEqual([
          text,
          text,
        ]);
        const unchanged = await post(first, state, drawn, scripts);
        // The half #138 asks for, and the quarter #140 keeps every fixture in.
        expect(unchanged).toBeLessThanOrEqual(DRAWN_MAX_BYTES);
        expect(unchanged).toBeLessThanOrEqual(LARGEST_UNCHANGED);
        expect(await post(first, state, filled, scripts)).toBeLessThanOrEqual(
          POST_MAX_BYTES,
        );
      }
    },
  );

  it.each(PARTS)(
    "still does both after a failed save of $key of $name, unchanged or filled to the limit",
    async ({ file, key }) => {
      const { state, text } = opening(file, key);
      const opened = drawnFrom(state, text);
      for (const full of [false, true]) {
        const answer = failed(key, text, fieldsIn(opened.controls, full));
        // With JavaScript on the page keeps its first state and its version.
        const on = drawnFrom(answer, text);
        // With it off the answer is the next page's state, and nothing more.
        const short = { ...postedOf(answer), answered: true } as const;
        const off = drawnFrom(short as unknown as PartState, undefined, {
          base: answer.base,
          drawing: drawingOf(answer),
        });
        expect(off.first).toEqual(short);

        for (const [controls, first, newest, scripts] of [
          [on.controls, opened.first, answer, true],
          [off.controls, off.first, short, false],
          // And a page drawn without its script, which then loads.
          [off.controls, off.first, short, true],
        ] as const) {
          const drawn = fieldsIn(controls, false);
          const filled = fieldsIn(controls, true);
          expect(drawn.get(OPENED_NAME)).toBe(text);
          if (!full)
            expect(
              await post(first, newest, drawn, scripts),
            ).toBeLessThanOrEqual(DRAWN_MAX_BYTES);
          expect(
            await post(first, newest, filled, scripts),
          ).toBeLessThanOrEqual(POST_MAX_BYTES);
        }
      }
    },
  );

  it.each(PARTS)(
    "is never measured as smaller than it is: $key of $name",
    async ({ file, key }) => {
      const { state, text } = opening(file, key);
      const version = { name: OPENED_NAME, value: text };
      const { controls, first } = drawnFrom(state);
      const measured = postBytes(state, stateBytes(first), version);
      for (const [filled, most] of [
        [false, measured.drawn],
        [true, measured.filled],
      ] as const) {
        const fields = fieldsIn(controls, filled);
        fields.append(OPENED_NAME, text);
        const actual = await post(first, state, fields, true);
        expect(actual).toBeLessThanOrEqual(most);
      }
      const names = new Set(controls.map(({ name }) => name));
      for (const own of ["site_id", "part", "base_version_id", "intent"])
        names.delete(own);
      expect(new Set(fieldsOf(state).map(({ name }) => name))).toEqual(names);
    },
  );

  it("is measured with the state twice, as React posts it with JavaScript on", async () => {
    const { state } = opening(SITES[0]?.[1] ?? {}, "business");
    const long = { ...state, status: "s".repeat(10_000) };
    const sizes = async (one: PartState) => {
      const { controls, first } = drawnFrom(one);
      const fields = fieldsIn(controls, false);
      return [
        await post(first, one, fieldsIn(controls, false), false),
        await post(first, one, fields, true),
        postBytes(one).drawn,
      ];
    };
    const [before, after] = [await sizes(state), await sizes(long)];
    const grown = after.map((size, at) => size - (before[at] ?? 0));

    expect(grown[0]).toBeGreaterThanOrEqual(10_000);
    expect(grown[1]).toBeGreaterThanOrEqual(20_000);
    expect(grown[2]).toBeGreaterThanOrEqual(grown[1] ?? 0);
  });

  it("goes without the version when the form could be filled past the limit, and is then as if never given one", () => {
    const { state, text } = opening(oversized(), OVERSIZED_PART);

    expect(postBytes(state).filled).toBeGreaterThan(POST_MAX_BYTES);
    expect(carries(markup(state, text))).toBe(false);
    expect(markup(state, text)).toBe(markup(state));
  });

  it("is never one whose empty fields could be filled past the limit", () => {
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
    expect(carries(markup(fields(40), text))).toBe(true);
    expect(carries(markup(fields(100), text))).toBe(false);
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
