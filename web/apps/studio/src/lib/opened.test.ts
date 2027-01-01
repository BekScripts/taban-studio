import { describe, expect, it } from "vitest";

import { contentAsSent, structureAsSent } from "./as-sent.ts";
import { isUnkept } from "./forms.ts";
import {
  OPENED_MAX_BYTES,
  STATE_MAX_BYTES,
  readOpened,
  withOpened,
} from "./opened.ts";
import { siteIdOf } from "./routes.ts";
import { isRecord } from "./site-editor/draft.ts";
import type { Json, JsonObject } from "./site-editor/schema.ts";
import { openState, partFor, partsFor } from "./site-editor/state.ts";
import { SITES, html, post, site } from "./site-editor/testing.tsx";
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

/** A part's form as opened, carrying its version. */
function opened(file: JsonObject, key: string) {
  const content = partFor(file, key);
  if (content !== undefined)
    return withOpened(openState(file, content, VERSION), SITE_ID, file);
  const structure = structurePartFor(file, key);
  if (structure === undefined) throw new Error(`no part ${key}`);
  return withOpened(openStructure(file, structure, VERSION), SITE_ID, file);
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

/** The failed save's answer, by the function the part's action uses. */
function answer(
  previous: unknown,
  file: JsonObject,
  key: string,
  form = sent(file, key),
  path = PATH,
) {
  const post = { previous, form, path };
  return partFor(file, key) === undefined
    ? structureAsSent(post, FAILURE)
    : contentAsSent(post, FAILURE);
}

/** The carried version's JSON, parsed. */
function envelope(state: { readonly opened?: string }): {
  site: Json;
  version: Json;
  part: Json;
  file: JsonObject;
} {
  if (state.opened === undefined) throw new Error("nothing carried");
  return JSON.parse(state.opened) as ReturnType<typeof envelope>;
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
      const before = opened(file, key);
      const again = answer(before, file, key);

      expect(before.opened).toBeDefined();
      expect(again).toEqual({ ...before, failure: FAILURE });
    },
  );

  it("holds no storage key, file size or words of a part the form doesn't draw", () => {
    const file = JSON.parse(JSON.stringify(FULL)) as JsonObject;
    const pages = file.pages as readonly JsonObject[];
    const heading = (page: number) =>
      JSON.stringify((pages[page]?.sections as JsonObject[])[0]?.heading);

    for (const { key } of [...partsFor(file), ...structureParts(file)]) {
      const text = opened(file, key).opened ?? "";
      expect([key, text]).toEqual([
        key,
        expect.not.stringMatching(/storage_key|"width"|"height"|poster_id/),
      ]);
      if (key !== "business") expect(text).not.toContain("lead_email");
    }
    const home = partsFor(file)[1]?.key ?? "";
    expect(opened(file, home).opened).toContain(heading(0));
    expect(opened(file, home).opened).not.toContain(heading(1));
    expect(envelope(opened(file, "look")).file).toEqual({});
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

    expect(opened(big, "business").opened).toBeUndefined();
    expect(opened(wide, "business").opened).toBeUndefined();
    expect(opened(big, "action").opened).toBeDefined();
  });
});

describe("a form already near what a post may hold", () => {
  it("goes without its version, and is otherwise the same", () => {
    const size = (value: unknown) =>
      new TextEncoder().encode(JSON.stringify(value)).length;
    const state = (pad: number) => ({
      part: "business",
      base: VERSION,
      pad: "w".repeat(pad),
    });
    const room = STATE_MAX_BYTES - size(withOpened(state(0), SITE_ID, FULL));

    expect(size(withOpened(state(room), SITE_ID, FULL))).toBe(STATE_MAX_BYTES);
    expect(withOpened(state(room + 1), SITE_ID, FULL)).toEqual(state(room + 1));
  });
});

describe("the version a browser sends back", () => {
  const good = opened(FULL, "business");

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
    const carried = { ...envelope(good), ...change };
    const previous = { ...good, opened: JSON.stringify(carried) };

    expect(readOpened(previous, FROM)).toBeUndefined();
    expect(answer(previous, FULL, "business")).toEqual({
      kept: false,
      failure: FAILURE,
    });
  });

  it.each([
    ["nothing", undefined],
    ["null", null],
    ["text", "opened"],
    ["a state with no version", { part: "business" }],
    ["a version that isn't text", { opened: { file: FULL } }],
    ["text that isn't JSON", { opened: "{" }],
    ["JSON that isn't an object", { opened: "null" }],
    ["brackets without end", { opened: "[".repeat(OPENED_MAX_BYTES) }],
    ["an inherited version", Object.create(good) as unknown],
  ])("is dropped when the state is %s", (_, previous) => {
    expect(readOpened(previous, FROM)).toBeUndefined();
    expect(isUnkept(answer(previous, FULL, "business"))).toBe(true);
  });

  it("is dropped over the bound, in characters or in bytes", () => {
    const text = good.opened ?? "";
    const padded = (length: number) => `${text}${" ".repeat(length)}`;
    const fits = padded(
      OPENED_MAX_BYTES - new TextEncoder().encode(text).length,
    );
    const accented = JSON.stringify({
      ...envelope(good),
      pad: "é".repeat(OPENED_MAX_BYTES / 2),
    });

    expect(readOpened({ opened: fits }, FROM)).toBeDefined();
    expect(readOpened({ opened: `${fits} ` }, FROM)).toBeUndefined();
    expect(accented.length).toBeLessThan(OPENED_MAX_BYTES);
    expect(readOpened({ opened: accented }, FROM)).toBeUndefined();
  });

  it.each([...partsFor(FULL), ...structureParts(FULL)])(
    "is dropped when any one value of $key doesn't fit the schema",
    ({ key }) => {
      const state = opened(FULL, key);
      const carried = envelope(state);
      const from = { ...FROM, part: key };
      const wrong = places(carried.file);
      const accepted = wrong.filter(({ put }) => {
        // 12.5 is nothing the site file holds anywhere.
        const file = put(12.5);
        const text = JSON.stringify({ ...carried, file });
        return readOpened({ opened: text }, from) !== undefined;
      });

      expect(readOpened(state, from)).toBeDefined();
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

    expect(readOpened({ opened: text }, FROM)).toBeUndefined();
  });

  it.each(PARTS.filter(({ name }) => name === "examples/full.json"))(
    "shows none of the unknown keys added to it, for $key",
    ({ file, key }) => {
      const before = opened(file, key);
      const carried = withUnknownKeys(envelope(before));
      const previous = {
        ...before,
        label: "sentinel-secret",
        elsewhere: ["sentinel-secret"],
        conflict: { id: "sentinel-secret" },
        server_only: "sentinel-secret",
        opened: JSON.stringify(carried),
      };
      const again = answer(previous, file, key);

      expect(previous.opened).toContain("sentinel-secret");
      expect(again).toEqual({ ...before, failure: FAILURE });
      expect(JSON.stringify(again)).not.toContain("sentinel-secret");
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
      opened(FULL, "business"),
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
      const again = answer(opened(FULL, key), FULL, key, form);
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
    const before = {
      ...opened(FULL, "business"),
      saved: 4,
      conflict: {
        id: OTHER_ID,
        number: 3,
        savedAt: "2026-01-02T03:04:05Z",
      },
    };
    const again = answer(before, FULL, "business");

    expect(again).not.toHaveProperty("conflict");
    expect(again).not.toHaveProperty("saved");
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
