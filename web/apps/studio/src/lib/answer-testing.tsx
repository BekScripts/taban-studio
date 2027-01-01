/**
 * Every part of every fixture and sample, every kind of answer to a post of
 * it, and the real forms drawn for them, for the tests of `answer.ts`,
 * `pack.ts` and `post-size.ts`.
 */
import { createRequire } from "node:module";

import { JSDOM } from "jsdom";
import { renderToReadableStream } from "react-dom/server";

import { SiteEditorForm } from "../components/site-editor/site-editor-form.tsx";
import { StructureForm } from "../components/structure/structure-form.tsx";

import type { PartAnswer, PartState } from "./answer.ts";
import { calledWithScripts } from "./answer.ts";
import { contentAsSent, structureAsSent } from "./as-sent.ts";
import { isUnkept } from "./forms.ts";
import { OPENED_NAME } from "./opened-field.ts";
import { openedText } from "./opened.ts";
import type { JsonObject } from "./site-editor/schema.ts";
import { openState, partFor, partsFor } from "./site-editor/state.ts";
import { SITES } from "./site-editor/testing.tsx";
import {
  openStructure,
  structurePartFor,
  structureParts,
} from "./structure/state.ts";
import { VERSION } from "./structure/testing.tsx";

// What Next.js itself posts an action with, in the browser.
const { encodeReply } = createRequire(import.meta.url)(
  "next/dist/compiled/react-server-dom-webpack/client.node",
) as { encodeReply: (value: unknown) => Promise<string | FormData> };

export const SITE_ID = "0b6a2f1e-9c3d-4e5f-8a7b-6c5d4e3f2a1b";

/** Every part of every fixture and sample. */
export const PARTS = SITES.flatMap(([name, file]) =>
  [...partsFor(file), ...structureParts(file)].map(({ key }) => ({
    name,
    key,
    file,
  })),
);

/** A part as its page opens it, and the version its form carries. */
export function opening(
  file: JsonObject,
  key: string,
): { readonly state: PartState; readonly text: string } {
  const text = openedText(
    { siteId: SITE_ID, versionId: VERSION, part: key },
    file,
  );
  if (text === undefined) throw new Error(`no version for ${key}`);
  const content = partFor(file, key);
  if (content !== undefined)
    return { state: openState(file, content, VERSION), text };
  const structure = structurePartFor(file, key);
  if (structure === undefined) throw new Error(`no part ${key}`);
  return { state: openStructure(file, structure, VERSION), text };
}

/** A named control of a form, as plain data: parsed pages add up. */
export interface Drawn {
  readonly name: string;
  readonly type: string;
  readonly value: string;
  readonly checked: boolean;
  readonly options: readonly string[];
  readonly most: number;
}

export interface Page {
  /** All of it, as sent. */
  readonly raw: string;
  /** The form's markup, without what React adds for itself. */
  readonly html: string;
  readonly controls: readonly Drawn[];
  /** The state React writes into the page, and a browser posts back. */
  readonly first: unknown;
}

const POST_TO = "/sites/x";

/** A part's form, and the action it is drawn on. */
export function formOf(
  opened: PartState,
  text: string | undefined,
  action: (previous: PartAnswer, form: FormData) => Promise<PartAnswer>,
) {
  const shared = {
    action,
    siteId: SITE_ID,
    newestHref: "/",
    postTo: POST_TO,
    opened: text,
  };
  return "view" in opened ? (
    <StructureForm {...shared} initial={opened} actionHref="/" />
  ) : (
    <SiteEditorForm {...shared} initial={opened} />
  );
}

/** What React gives a page drawn for the answer to a post without scripts. */
export function formStateOf(answer: PartAnswer) {
  return [answer, `p${POST_TO}`, "action", 0] as never;
}

/** A part's page as the server draws it, opened or for an answer. */
export async function pageOf(
  opened: PartState,
  text?: string,
  answer?: PartAnswer,
): Promise<Page> {
  let first: unknown;
  const prefix = () => ({
    name: null,
    method: "POST",
    encType: "",
    data: null,
  });
  const action = Object.assign(() => Promise.resolve(opened), {
    $$FORM_ACTION: prefix,
    $$IS_SIGNATURE_EQUAL: () => true,
    bind: (_: unknown, state: unknown) => {
      first = state;
      return Object.assign(() => undefined, { $$FORM_ACTION: prefix });
    },
  });
  const stream = await renderToReadableStream(
    formOf(opened, text, action),
    answer === undefined ? {} : { formState: formStateOf(answer) },
  );
  const raw = await new Response(stream).text();
  const html = raw.replaceAll(/<!--.*?-->/g, "");
  return {
    raw,
    html,
    get controls() {
      return controlsIn(html);
    },
    first,
  };
}

/** The last form's controls: answers of most kinds draw the same ones. */
let last: { readonly tags: string; readonly controls: readonly Drawn[] } = {
  tags: "",
  controls: [],
};

/**
 * A form's named controls. Only their own tags are parsed, which is most of
 * the time these tests take: React escapes every `<` and `>` in a value.
 */
function controlsIn(html: string): readonly Drawn[] {
  const tags = (
    html.match(/<\/?(?:input|select|optgroup|option|textarea)\b[^>]*>[^<]*/g) ??
    []
  ).join("");
  if (tags === last.tags) return last.controls;
  // A fragment, not a whole window: there are thousands of these pages.
  const controls = [
    ...JSDOM.fragment(tags).querySelectorAll<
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
  last = { tags, controls };
  return controls;
}

/**
 * How full a form is: as drawn, or every field at its most, in characters of
 * three bytes, or in control characters, which JSON spells out in six. Each
 * field's text is its own, so that packing can't share it.
 */
export type Fill = "drawn" | "wide" | "control";

/** What a form posts, besides React's own fields. */
export function fieldsIn(controls: readonly Drawn[], fill: Fill): FormData {
  const form = new FormData();
  const full = fill !== "drawn";
  const longest = (values: readonly string[]) =>
    values.reduce((a, b) => (b.length > a.length ? b : a), "");
  const radios = new Map<string, string[]>();
  let count = 0;
  for (const { name, type, value, checked, options, most } of controls) {
    if (type === "radio") {
      const values = radios.get(name) ?? [];
      if (full || checked) values.push(value);
      radios.set(name, values);
    } else if (type === "checkbox") {
      if (full || checked) form.append(name, "on");
    } else if (!full || type === "hidden") {
      form.append(name, value.replaceAll(/\r?\n/g, "\r\n"));
    } else if (type === "select-one") {
      form.append(name, longest(options));
    } else {
      if (!(most > 0)) throw new Error(`${name} has no limit`);
      count += 1;
      form.append(
        name,
        fill === "wide"
          ? String.fromCodePoint(0x4e00 + count).repeat(most)
          : String(count).slice(0, most).padEnd(most, "\u0001"),
      );
    }
  }
  for (const [name, values] of radios)
    if (values.length > 0) form.append(name, longest(values));
  // The longest button, and a conflict's version, which come and go.
  form.append("intent", `remove:${"x".repeat(200)}`);
  form.append("overwrite_base", VERSION);
  return form;
}

async function sizeOf(body: FormData): Promise<number> {
  return (await new Response(body).arrayBuffer()).byteLength;
}

/**
 * The bytes of a whole post. `first` is the state in the hidden fields the
 * server drew for React, which a browser posts with JavaScript on or off.
 * With it on, `newest` goes through what the page's script does to a post.
 */
export async function post(
  first: unknown,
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
  if (!scripts) return sizeOf(body);
  let sent: unknown[] = [];
  await calledWithScripts((...args) => {
    sent = args;
    return Promise.resolve(newest);
  })(newest, body);
  const reply = await encodeReply(sent);
  if (typeof reply === "string") throw new Error("expected a form");
  return sizeOf(reply);
}

export const KINDS = [
  "errors",
  "conflict",
  "refusal",
  "outage",
  "changed",
] as const;
export type Kind = (typeof KINDS)[number];

const LONG =
  "This is a field error as long as the longest the form is likely to show, with a sentence on what to do next.";

/** Every named field in error, and every one in the summary. */
function allWrong(state: PartState): PartState {
  const errors: { id: string; label: string; message: string }[] = [];
  const marked = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(marked);
    if (typeof value !== "object" || value === null) return value;
    const inside = Object.fromEntries(
      Object.entries(value).map(([name, one]) => [name, marked(one)]),
    );
    const { id, name } = inside;
    if (typeof id !== "string" || typeof name !== "string") return inside;
    errors.push({ id, label: "A label of a field", message: LONG });
    return { ...inside, error: LONG };
  };
  const drawn =
    "tree" in state
      ? { tree: marked(state.tree) }
      : { view: marked(state.view) };
  return { ...state, ...drawn, errors } as PartState;
}

/** The five answers to a post that show what was typed, for one part. */
export function answersTo(
  key: string,
  text: string,
  form: FormData,
): Readonly<Record<Kind, PartState>> {
  form.set("site_id", SITE_ID);
  form.set(OPENED_NAME, text);
  const sent = { form, path: `/sites/${SITE_ID}` };
  const failure = { kind: "unavailable", requestId: SITE_ID } as const;
  const outage = /^(business|media|page:)/.test(key)
    ? contentAsSent(sent, failure)
    : structureAsSent(sent, failure);
  if (isUnkept(outage)) throw new Error("no form");
  const plain: PartState = { ...outage };
  delete (plain as { failure?: unknown }).failure;
  return {
    outage,
    conflict: {
      ...plain,
      conflict: {
        id: VERSION,
        number: 999,
        savedAt: "2026-01-02T03:04:05.123456Z",
      },
    },
    refusal: {
      ...plain,
      elsewhere: ["This site's client is archived: nothing can be saved."],
    },
    changed: {
      ...plain,
      status: "Moved the section up. Nothing is saved until you press Save.",
    },
    errors: allWrong(plain),
  };
}
