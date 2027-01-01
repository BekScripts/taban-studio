import { describe, expect, it } from "vitest";

import { contentAsSent, structureAsSent } from "./as-sent.ts";
import { isUnkept } from "./forms.ts";
import { HELD_NAME, OPENED_NAME } from "./opened-field.ts";
import {
  OPENED_MAX_BYTES,
  openedText,
  readOpened,
  withOpened,
} from "./opened.ts";
import { siteIdOf } from "./routes.ts";
import { isRecord } from "./site-editor/draft.ts";
import type { Json, JsonObject } from "./site-editor/schema.ts";
import { openState, partFor, partsFor } from "./site-editor/state.ts";
import { SITES, html, post, site } from "./site-editor/testing.tsx";
import type { StructureState } from "./structure/state.ts";
import {
  openStructure,
  structurePartFor,
  structureParts,
} from "./structure/state.ts";
import { VERSION, structureHtml } from "./structure/testing.tsx";

const SITE_ID = "0b6a2f1e-9c3d-4e5f-8a7b-6c5d4e3f2a1b";
const OTHER_ID = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const PATH = `/sites/${SITE_ID}?part=business`;
const FAILURE = { kind: "api-unreachable" } as const;

/** Every part of every fixture and sample, with how its form opens. */
const PARTS = SITES.flatMap(([name, file]) =>
  [...partsFor(file), ...structureParts(file)].map(({ key }) => ({
    name,
    key,
    file,
  })),
);

/** A part's form as opened, and the version its page gives it to carry. */
function opened(file: JsonObject, key: string) {
  const content = partFor(file, key);
  const structure = structurePartFor(file, key);
  const from = { siteId: SITE_ID, versionId: VERSION, part: key };
  const text = openedText(from, file);
  if (content !== undefined)
    return { state: openState(file, content, VERSION), text };
  if (structure === undefined) throw new Error(`no part ${key}`);
  return { state: openStructure(file, structure, VERSION), text };
}

/** What the part's form posts when nothing is touched, and `fill` typed. */
function sent(
  file: JsonObject,
  key: string,
  fill: Readonly<Record<string, string>> = {},
): FormData {
  const content = partFor(file, key);
  const form = post(
    content === undefined ? structureHtml(file, key) : html(file, content),
    fill,
  );
  form.set("site_id", SITE_ID);
  form.set("base_version_id", VERSION);
  form.set("part", key);
  return form;
}

type Place = "the field" | "the held field" | "the state";
const PLACES: readonly Place[] = ["the field", "the held field", "the state"];

/**
 * The failed save's answer, by the function the part's action uses, to a post
 * carrying `text` in one of the places a post can have it.
 */
function answer(
  text: unknown,
  file: JsonObject,
  key: string,
  form = sent(file, key),
  path = PATH,
  place: Place = "the field",
  previous: object = {},
) {
  if (place === "the state") previous = { ...previous, opened: text };
  else if (typeof text === "string")
    form.set(place === "the field" ? OPENED_NAME : HELD_NAME, text);
  const post = { previous, form, path };
  return partFor(file, key) === undefined
    ? structureAsSent(post, FAILURE)
    : contentAsSent(post, FAILURE);
}

/** The carried version's JSON, parsed. */
function envelope(text: string | undefined): {
  site: Json;
  version: Json;
  part: Json;
  file: JsonObject;
} {
  if (text === undefined) throw new Error("nothing carried");
  return JSON.parse(text) as ReturnType<typeof envelope>;
}

/** An answer without the version it hands on. */
function drawn(state: object): object {
  return Object.fromEntries(
    Object.entries(state).filter(([name]) => name !== "opened"),
  );
}

const FULL = site("examples/full.json");
const FROM = { siteId: SITE_ID, versionId: VERSION, part: "business" };

/** Each place in a value, as a function that puts something else there. */
function places(
  value: Json,
  path = "",
  put: (next: Json) => Json = (next) => next,
): { readonly path: string; readonly put: (next: Json) => Json }[] {
  const here = path === "" ? [] : [{ path, put }];
  if (Array.isArray(value)) {
    const list = value as readonly Json[];
    return [
      ...here,
      ...list.flatMap((entry, index) =>
        places(entry, `${path}[${String(index)}]`, (next) =>
          put(list.map((old, at) => (at === index ? next : old))),
        ),
      ),
    ];
  }
  if (!isRecord(value)) return here;
  return [
    ...here,
    ...Object.entries(value as JsonObject).flatMap(([key, entry]) =>
      places(entry, path === "" ? key : `${path}.${key}`, (next) =>
        put({ ...(value as JsonObject), [key]: next }),
      ),
    ),
  ];
}

/** A value with a key nobody knows added to every object in it. */
function withUnknownKeys(value: Json): Json {
  if (Array.isArray(value))
    return (value as readonly Json[]).map(withUnknownKeys);
  if (!isRecord(value)) return value;
  return {
    ...Object.fromEntries(
      Object.entries(value as JsonObject).map(([key, entry]) => [
        key,
        withUnknownKeys(entry),
      ]),
    ),
    server_only: "sentinel-secret",
  };
}

describe("the version a form carries", () => {
  it.each(PARTS)(
    "draws $key of $name again just as the whole version does",
    ({ file, key }) => {
      const { state, text } = opened(file, key);

      expect(text).toBeDefined();
      for (const place of PLACES) {
        const form = sent(file, key);
        const again = answer(text, file, key, form, PATH, place);
        expect(drawn(again)).toEqual({ ...state, failure: FAILURE });
        // Handed on as it was, or not at all; and never to a form that holds it.
        const { opened: next } = again as { opened?: string };
        expect([undefined, text]).toContain(next);
        if (place === "the held field") expect(next).toBeUndefined();
      }
    },
  );

  it("holds no storage key, file size or words of a part the form doesn't draw", () => {
    const file = JSON.parse(JSON.stringify(FULL)) as JsonObject;
    const pages = file.pages as readonly JsonObject[];
    const heading = (page: number) =>
      JSON.stringify((pages[page]?.sections as JsonObject[])[0]?.heading);

    for (const { key } of [...partsFor(file), ...structureParts(file)]) {
      const text = opened(file, key).text ?? "";
      expect([key, text]).toEqual([
        key,
        expect.not.stringMatching(/storage_key|"width"|"height"|poster_id/),
      ]);
      if (key !== "business") expect(text).not.toContain("lead_email");
    }
    const home = partsFor(file)[1]?.key ?? "";
    expect(opened(file, home).text).toContain(heading(0));
    expect(opened(file, home).text).not.toContain(heading(1));
    expect(envelope(opened(file, "look").text).file).toEqual({});
  });

  it("isn't carried when it is over the bound", () => {
    const business = FULL.business as JsonObject;
    const big = {
      ...FULL,
      business: { ...business, about: "w".repeat(OPENED_MAX_BYTES) },
    };
    const wide = {
      ...FULL,
      business: {
        ...business,
        about: "é".repeat(OPENED_MAX_BYTES / 2),
      },
    };

    expect(opened(big, "business").text).toBeUndefined();
    expect(opened(wide, "business").text).toBeUndefined();
    expect(opened(big, "action").text).toBeDefined();
  });
});

describe("the version a browser sends back", () => {
  const { text: good } = opened(FULL, "business");

  it("is used for the same site, version and part", () => {
    expect(readOpened(good, FROM)).toBeDefined();
  });

  it.each([
    ["another site's id", { site: OTHER_ID }],
    ["another version's id", { version: OTHER_ID }],
    ["another part", { part: "media" }],
    ["no site", { site: null }],
    ["a version that isn't a string", { version: 1 }],
    ["a file that isn't an object", { file: [] }],
    ["no file", { file: null }],
  ])("is dropped with %s, leaving no form", (_, change) => {
    const text = JSON.stringify({ ...envelope(good), ...change });

    expect(readOpened(text, FROM)).toBeUndefined();
    for (const place of PLACES) {
      const form = sent(FULL, "business");
      expect(answer(text, FULL, "business", form, PATH, place)).toEqual({
        kept: false,
        failure: FAILURE,
      });
    }
  });

  it.each([
    ["nothing", undefined],
    ["null", null],
    ["an object", { file: FULL }],
    ["text that isn't JSON", "{"],
    ["JSON that isn't an object", "null"],
    ["brackets without end", "[".repeat(OPENED_MAX_BYTES)],
  ])("is dropped when it is %s", (_, text) => {
    expect(readOpened(text, FROM)).toBeUndefined();
    for (const place of PLACES) {
      const form = sent(FULL, "business");
      const again = answer(text, FULL, "business", form, PATH, place);
      expect(isUnkept(again)).toBe(true);
    }
  });

  it("isn't taken from a state that only inherits it, or isn't an object", () => {
    for (const previous of [
      Object.create({ opened: good }) as object,
      null,
      "opened",
    ]) {
      const form = sent(FULL, "business");
      const again = contentAsSent({ previous, form, path: PATH }, FAILURE);
      expect(isUnkept(again)).toBe(true);
    }
  });

  it("is dropped over the bound, in characters or in bytes", () => {
    const text = good ?? "";
    const padded = (length: number) => `${text}${" ".repeat(length)}`;
    const fits = padded(
      OPENED_MAX_BYTES - new TextEncoder().encode(text).length,
    );
    const accented = JSON.stringify({
      ...envelope(good),
      pad: "é".repeat(OPENED_MAX_BYTES / 2),
    });

    expect(readOpened(fits, FROM)).toBeDefined();
    expect(readOpened(`${fits} `, FROM)).toBeUndefined();
    expect(accented.length).toBeLessThan(OPENED_MAX_BYTES);
    expect(readOpened(accented, FROM)).toBeUndefined();
  });

  it.each([...partsFor(FULL), ...structureParts(FULL)])(
    "is dropped when any one value of $key doesn't fit the schema",
    ({ key }) => {
      const { text: whole } = opened(FULL, key);
      const carried = envelope(whole);
      const from = { ...FROM, part: key };
      const wrong = places(carried.file);
      const accepted = wrong.filter(({ put }) => {
        // 12.5 is nothing the site file holds anywhere.
        const file = put(12.5);
        const text = JSON.stringify({ ...carried, file });
        return readOpened(text, from) !== undefined;
      });

      expect(readOpened(whole, from)).toBeDefined();
      if (key !== "look") expect(wrong.length).toBeGreaterThan(3);
      expect(accepted.map(({ path }) => path)).toEqual([]);
    },
  );

  it("is dropped when a value the schema requires is missing", () => {
    const carried = envelope(good);
    const business = Object.fromEntries(
      Object.entries(carried.file.business as JsonObject).filter(
        ([key]) => key !== "name",
      ),
    );
    const text = JSON.stringify({
      ...carried,
      file: { ...carried.file, business },
    });

    expect(readOpened(text, FROM)).toBeUndefined();
  });

  it.each(PARTS.filter(({ name }) => name === "examples/full.json"))(
    "shows none of the unknown keys added to it, for $key",
    ({ file, key }) => {
      const { state, text } = opened(file, key);
      const carried = JSON.stringify(withUnknownKeys(envelope(text)));
      const previous = {
        ...state,
        label: "sentinel-secret",
        elsewhere: ["sentinel-secret"],
        conflict: { id: "sentinel-secret" },
        server_only: "sentinel-secret",
      };

      expect(carried).toContain("sentinel-secret");
      for (const place of PLACES) {
        const form = sent(file, key);
        const again = answer(carried, file, key, form, PATH, place, previous);
        expect(drawn(again)).toEqual({ ...state, failure: FAILURE });
        expect(JSON.stringify(again)).not.toContain("sentinel-secret");
      }
    },
  );

  it("is dropped when the page is another site's, or no site's", () => {
    for (const path of [
      `/sites/${OTHER_ID}?part=business`,
      `/sites/${SITE_ID}/current`,
      `/sites/${SITE_ID.toUpperCase()}`,
      "/clients/new",
      "/",
    ]) {
      const again = answer(good, FULL, "business", undefined, path);
      expect([path, isUnkept(again)]).toEqual([path, true]);
    }
  });

  it("is dropped when the post is for another version, or none", () => {
    for (const base of [OTHER_ID, "", "constructor"]) {
      const form = sent(FULL, "business");
      form.set("base_version_id", base);
      expect(isUnkept(answer(good, FULL, "business", form))).toBe(true);
    }
  });
});

describe("a form drawn again as it was sent", () => {
  it("shows what was typed, a field marked as still to fill in included", () => {
    const again = answer(
      opened(FULL, "business").text,
      FULL,
      "business",
      sent(FULL, "business", {
        "business.trade": "typed trade",
        "business.tagline": "",
        "business.tagline~mark": "on",
        "business.tagline~note": "Ask Rowan",
      }),
    );
    const text = JSON.stringify(again);

    expect(text).toContain("typed trade");
    expect(text).toContain('"note":"Ask Rowan"');
  });

  it("keeps the section being added and its place, and only ones on offer", () => {
    const key = "sections:";
    const chosen = (section: string, at: string) => {
      const form = sent(FULL, key, {
        new_section: section,
        new_section_at: at,
      });
      const again = answer(opened(FULL, key).text, FULL, key, form);
      if (isUnkept(again) || !("view" in again)) throw new Error("no form");
      return again.view.kind === "sections" ? again.view.add.chosen : undefined;
    };
    const first = openStructure(
      FULL,
      structurePartFor(FULL, key) ?? { kind: "look", key, label: "" },
      VERSION,
    ).view;
    if (first.kind !== "sections") throw new Error("not a section list");
    const offered =
      first.add.groups.flatMap((group) => group.options)[0]?.value ?? "";

    expect(chosen(offered, "1")).toEqual({ section: offered, at: "1" });
    expect(chosen("sentinel", "99")).toEqual({ section: "", at: "" });
  });

  it("doesn't carry a conflict over: the next save asks the API", () => {
    const { state, text } = opened(FULL, "business");
    const before = {
      ...state,
      saved: 4,
      conflict: {
        id: OTHER_ID,
        number: 3,
        savedAt: "2026-01-02T03:04:05Z",
      },
    };
    const form = sent(FULL, "business");
    const again = answer(
      text,
      FULL,
      "business",
      form,
      PATH,
      "the state",
      before,
    );

    expect(isUnkept(again)).toBe(false);
    expect(again).not.toHaveProperty("conflict");
    expect(again).not.toHaveProperty("saved");
  });
});

describe("handing a version on in an answer", () => {
  const { state, text } = opened(FULL, "look");
  const next = (posted: { text: unknown; held: boolean }) =>
    withOpened(state as StructureState, SITE_ID, FULL, posted);

  it("is done only for a post that carried one, and a form that doesn't hold it", () => {
    expect(next({ text, held: false })).toEqual({ ...state, opened: text });
    expect(next({ text, held: true })).toEqual(state);
    expect(next({ text: undefined, held: false })).toEqual(state);
  });
});

describe("the site a path is the page of", () => {
  it("is the id in the path, and nothing else", () => {
    expect(siteIdOf(`/sites/${SITE_ID}`)).toBe(SITE_ID);
    expect(siteIdOf(`/sites/${SITE_ID}?part=look`)).toBe(SITE_ID);
    expect(siteIdOf("/sites/nope")).toBeUndefined();
    expect(siteIdOf(`/clients/${SITE_ID}`)).toBeUndefined();
  });
});
