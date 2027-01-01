/**
 * Carrying a version never makes a save too big that would have fitted
 * (#114). Whole posts are built from the real forms' markup, and encoded by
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

import { contentAsSent, structureAsSent } from "./as-sent.ts";
import { isUnkept } from "./forms.ts";
import { HELD_NAME, OPENED_NAME } from "./opened-field.ts";
import { openedText } from "./opened.ts";
import type { PartState } from "./post-size.ts";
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
import { SITES, dom } from "./site-editor/testing.tsx";
import type { StructureState } from "./structure/state.ts";
import {
  openStructure,
  structurePartFor,
  structureParts,
} from "./structure/state.ts";
import { VERSION } from "./structure/testing.tsx";

const SITE_ID = "0b6a2f1e-9c3d-4e5f-8a7b-6c5d4e3f2a1b";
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

/** A part's real form, as the server draws it. */
function markup(state: PartState, opened?: string): string {
  const shared = { siteId: SITE_ID, newestHref: "/", postTo: "/", opened };
  return renderToStaticMarkup(
    "tree" in state ? (
      <SiteEditorForm
        action={() => Promise.resolve(state)}
        initial={state}
        {...shared}
      />
    ) : (
      <StructureForm
        action={() => Promise.resolve(state)}
        initial={state}
        {...shared}
        actionHref="/"
      />
    ),
  );
}

/** What a form posts: as drawn, or with every field at its most. */
function fieldsIn(html: string, filled: boolean): FormData {
  const form = new FormData();
  const document = dom(html);
  const longest = (values: readonly string[]) =>
    values.reduce((a, b) => (b.length > a.length ? b : a), "");
  const radios = new Map<string, string[]>();
  for (const control of document.querySelectorAll<
    HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
  >("input[name], select[name], textarea[name]")) {
    const { name, type } = control;
    if (type === "radio") {
      const { checked, value } = control as HTMLInputElement;
      const values = radios.get(name) ?? [];
      if (filled || checked) values.push(value);
      radios.set(name, values);
    } else if (type === "checkbox") {
      if (filled || (control as HTMLInputElement).checked)
        form.append(name, "on");
    } else if (!filled || type === "hidden") {
      form.append(name, control.value.replaceAll(/\r?\n/g, "\r\n"));
    } else if (type === "select-one") {
      const { options } = control as HTMLSelectElement;
      form.append(name, longest([...options].map(({ value }) => value)));
    } else {
      const most = Number(control.getAttribute("maxlength"));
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
 */
async function post(
  first: PartState,
  state: PartState,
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
  for (const [name, value] of fields)
    body.append(scripts && name === OPENED_NAME ? HELD_NAME : name, value);
  if (!scripts) return size(body);
  const reply = await encodeReply([state, body]);
  if (typeof reply === "string") throw new Error("expected a form");
  return size(reply);
}

/** The answer when every field was filled to its most and the API was down. */
function answered(
  key: string,
  text: string,
  form: FormData,
  name = HELD_NAME,
): PartState {
  form.set("site_id", SITE_ID);
  form.set(name, text);
  const sent = { previous: {}, form, path: `/sites/${SITE_ID}` };
  const failure = { kind: "api-unreachable" } as const;
  const answer = /^(business|media|page:)/.test(key)
    ? contentAsSent(sent, failure)
    : structureAsSent(sent, failure);
  if (isUnkept(answer)) throw new Error("no form");
  return answer;
}

const carries = (html: string) => html.includes(`name="${OPENED_NAME}"`);

describe("a post that carries a version", () => {
  it.each(PARTS)(
    "fits however $key of $name is filled in, and one that can't be sure to is unchanged",
    async ({ file, key }) => {
      const { state, text } = opening(file, key);
      const html = markup(state, text);
      if (!carries(html)) {
        expect(html).toBe(markup(state));
        return;
      }
      for (const scripts of [true, false]) {
        const drawn = fieldsIn(html, false);
        const filled = fieldsIn(html, true);
        expect(filled.get(OPENED_NAME)).toBe(text);
        expect(await post(state, state, drawn, scripts)).toBeLessThanOrEqual(
          DRAWN_MAX_BYTES,
        );
        expect(await post(state, state, filled, scripts)).toBeLessThanOrEqual(
          POST_MAX_BYTES,
        );
      }
    },
  );

  it.each(PARTS)(
    "still fits after an answer with $key of $name filled to the limit",
    async ({ file, key }) => {
      const { state, text } = opening(file, key);
      const answer = answered(key, text, fieldsIn(markup(state), true));
      const version = { name: HELD_NAME, value: text };
      if (!fits(postBytes(answer, stateBytes(state), version))) return;

      const filled = fieldsIn(markup(answer), true);
      filled.append(HELD_NAME, text);
      expect(await post(state, answer, filled, true)).toBeLessThanOrEqual(
        POST_MAX_BYTES,
      );
    },
  );

  it.each(PARTS)(
    "fits after an answer without JavaScript that hands the version on: $key of $name",
    async ({ file, key }) => {
      const { state, text } = opening(file, key);
      for (const full of [false, true]) {
        const sent = fieldsIn(markup(state), full);
        const answer = answered(key, text, sent, OPENED_NAME);
        const html = markup(answer);
        // In the answer's state or not at all, and never in a field as well.
        expect(carries(html)).toBe(false);
        if (answer.opened === undefined) continue;
        expect(answer.opened).toBe(text);
        const filled = fieldsIn(html, true);
        for (const scripts of [true, false])
          expect(
            await post(answer, answer, filled, scripts),
          ).toBeLessThanOrEqual(POST_MAX_BYTES);
      }
    },
  );

  it.each(PARTS)(
    "is never measured as smaller than it is: $key of $name",
    async ({ file, key }) => {
      const { state, text } = opening(file, key);
      const version = { name: OPENED_NAME, value: text };
      const measured = postBytes(state, stateBytes(state), version);
      const html = markup(state);
      for (const [filled, most] of [
        [false, measured.drawn],
        [true, measured.filled],
      ] as const) {
        const fields = fieldsIn(html, filled);
        fields.append(OPENED_NAME, text);
        const actual = await post(state, state, fields, true);
        expect(actual).toBeLessThanOrEqual(most);
      }
      const drawn = new Set(dom(html).querySelectorAll("[name]").values());
      const names = new Set([...drawn].map((one) => one.getAttribute("name")));
      for (const own of ["site_id", "part", "base_version_id", "intent"])
        names.delete(own);
      expect(new Set(fieldsOf(state).map(({ name }) => name))).toEqual(names);
    },
  );

  it("is most parts, but not the largest page: that is over half the limit before anything is carried", () => {
    const measured = PARTS.map(({ name, file, key }) => {
      const { state, text } = opening(file, key);
      const carried = carries(markup(state, text));
      return { what: `${name} ${key}`, carried, ...postBytes(state) };
    }).sort((a, b) => b.drawn - a.drawn);
    const left = measured.filter(({ carried }) => !carried);

    expect(measured[0]).toMatchObject({
      what: "lumenpetal-nail-studio page:",
      carried: false,
    });
    expect(left.length).toBeLessThan(measured.length / 10);
    for (const { drawn } of left)
      expect(drawn).toBeGreaterThan(DRAWN_MAX_BYTES - 10_000);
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
