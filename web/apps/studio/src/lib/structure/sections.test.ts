import { describe, expect, it } from "vitest";

import { post, site, SITES } from "../site-editor/testing.tsx";
import type { Json, JsonObject } from "../site-editor/schema.ts";
import { isPlaceholder, isRecord, own } from "../site-editor/draft.ts";

import { SECTION_TYPES } from "./catalogue.ts";
import {
  RESERVED_IDS,
  addGroups,
  needsInput,
  newSectionId,
  readAddChoice,
  startSection,
} from "./new-section.ts";
import type { PageRef, Row } from "./sections.ts";
import {
  QUOTE_MESSAGE,
  changeRows,
  checkRows,
  readListIntent,
  readRows,
  savedSections,
  sectionsNote,
  sectionsToSave,
  withSections,
} from "./sections.ts";
import { sectionsState, structureParts } from "./state.ts";
import { VERSION, structureHtml, structurePart } from "./testing.tsx";

const FULL = "examples/full.json";
const CLOVERMINT = "clovermint-lawn-co";

function pageOf(siteFile: JsonObject, slug: string): PageRef {
  const part = structurePart(siteFile, `sections:${slug}`);
  if (part.kind !== "sections") throw new Error("not a section list");
  return part.page;
}

/** The list's form, from a draft of rows or as the version holds it. */
function listHtml(
  siteFile: JsonObject,
  slug: string,
  rows?: readonly Row[],
  extra: { readonly confirm?: number } = {},
): string {
  const key = `sections:${slug}`;
  const part = structurePart(siteFile, key);
  if (part.kind !== "sections") throw new Error("not a section list");
  return structureHtml(
    siteFile,
    key,
    rows === undefined
      ? undefined
      : sectionsState(siteFile, part, VERSION, rows, new Map(), [], extra),
  );
}

/** Reads a post of the list, failing the test if it was refused as tampered. */
function rowsOf(
  siteFile: JsonObject,
  slug: string,
  form: FormData,
): readonly Row[] {
  const read = readRows(siteFile, pageOf(siteFile, slug), form);
  if (read === undefined) throw new Error("the post was refused");
  return read.rows;
}

/** Presses a button on the list: the rows it leaves. */
function press(
  siteFile: JsonObject,
  slug: string,
  intent: string,
  rows?: readonly Row[],
  fill: Readonly<Record<string, string>> = {},
) {
  const page = pageOf(siteFile, slug);
  const form = post(listHtml(siteFile, slug, rows), fill);
  const read = rowsOf(siteFile, slug, form);
  const wanted = readListIntent(intent, page, read.length);
  if (
    wanted === undefined ||
    wanted.kind === "save" ||
    wanted.kind === "overwrite"
  ) {
    throw new Error(`not a change: ${intent}`);
  }
  return changeRows(siteFile, page, read, wanted, form);
}

function changed(change: ReturnType<typeof press>): readonly Row[] {
  if (change === undefined || "error" in change)
    throw new Error("the change was refused");
  return change.rows;
}

/** The site file a save of these rows writes. */
function saveOf(
  siteFile: JsonObject,
  slug: string,
  rows: readonly Row[],
): JsonObject {
  const page = pageOf(siteFile, slug);
  return withSections(siteFile, page, sectionsToSave(siteFile, page, rows));
}

const PAGES = SITES.flatMap(([name, siteFile]) =>
  structureParts(siteFile)
    .filter((part) => part.kind === "sections")
    .map((part) => [name, part.key.slice("sections:".length)] as const),
);

describe("a page's section list", () => {
  it.each(PAGES)("%s /%s saved unchanged gives the same file", (name, slug) => {
    const siteFile = site(name);

    const rows = rowsOf(siteFile, slug, post(listHtml(siteFile, slug)));

    expect(saveOf(siteFile, slug, rows)).toEqual(siteFile);
    expect(sectionsNote(siteFile, pageOf(siteFile, slug), rows)).toBe(
      `Saved sections on ${slug === "" ? "/" : `/${slug}`}`,
    );
  });

  it("moves a section, keeping where it came from and all of its content", () => {
    const siteFile = site(FULL);
    const before = savedSections(siteFile, pageOf(siteFile, ""));

    const rows = changed(press(siteFile, "", "down:pages[0].sections[1]"));
    const after = saveOf(siteFile, "", rows);

    expect(rows.map((row) => row.from).slice(0, 3)).toEqual([0, 2, 1]);
    expect(savedSections(after, pageOf(after, ""))).toEqual([
      before[0],
      before[2],
      before[1],
      ...before.slice(3),
    ]);
    expect(sectionsNote(siteFile, pageOf(siteFile, ""), rows)).toBe(
      "Reordered sections on /",
    );
  });

  it("keeps a move through the next post, as the form draws it", () => {
    const siteFile = site(FULL);
    const moved = changed(press(siteFile, "", "up:pages[0].sections[2]"));

    const again = rowsOf(siteFile, "", post(listHtml(siteFile, "", moved)));

    expect(again.map((row) => row.from)).toEqual(moved.map((row) => row.from));
  });

  it("changes a layout, and nothing else in the section", () => {
    const siteFile = site(FULL);

    const rows = rowsOf(
      siteFile,
      "",
      post(listHtml(siteFile, ""), { "pages[0].sections[0].layout": "cover" }),
    );
    const after = savedSections(
      saveOf(siteFile, "", rows),
      pageOf(siteFile, ""),
    );
    const before = savedSections(siteFile, pageOf(siteFile, ""));

    expect(after[0]).toEqual({ ...before[0], layout: "cover" });
    expect(after.slice(1)).toEqual(before.slice(1));
    expect(sectionsNote(siteFile, pageOf(siteFile, ""), rows)).toBe(
      "Changed a layout on /",
    );
  });

  it("refuses a layout the section's type doesn't have", () => {
    const siteFile = site(FULL);

    const read = readRows(
      siteFile,
      pageOf(siteFile, ""),
      post(listHtml(siteFile, ""), { "pages[0].sections[0].layout": "grid" }),
    );

    expect(read?.errors.get("pages[0].sections[0].layout")).toBe(
      "Choose one of the layouts.",
    );
    expect(read?.rows[0]?.layout).toBe("split");
  });

  it("hides a section, keeping it in the file, and shows it again", () => {
    const siteFile = site(FULL);
    const page = pageOf(siteFile, "");

    const hidden = rowsOf(
      siteFile,
      "",
      post(listHtml(siteFile, ""), { "pages[0].sections[5].hidden": "on" }),
    );
    const saved = saveOf(siteFile, "", hidden);
    const shown = rowsOf(saved, "", post(listHtml(saved, "")));
    const unticked = rowsOf(
      saved,
      "",
      post(listHtml(saved, ""), { "pages[0].sections[5].hidden": "" }),
    );

    expect(savedSections(saved, page)[5]).toMatchObject({ hidden: true });
    expect(sectionsNote(siteFile, page, hidden)).toBe("Hid a section on /");
    expect(shown[5]?.hidden).toBe(true);
    expect(saveOf(saved, "", unticked)).toEqual(siteFile);
  });

  it.each([
    ["an unknown origin", { "pages[0].sections[0]~from": "99" }],
    ["a repeated origin", { "pages[0].sections[1]~from": "0" }],
    ["an inherited name", { "pages[0].sections[0]~from": "__proto__" }],
    ["too many rows", { "pages[0].sections~count": "1000" }],
    ["no count", { "pages[0].sections~count": "" }],
    [
      "a new row of an unknown type",
      {
        "pages[0].sections[0]~from": "new",
        "pages[0].sections[0]~type": "carousel",
      },
    ],
    [
      "a new row of an inherited type",
      {
        "pages[0].sections[0]~from": "new",
        "pages[0].sections[0]~type": "constructor",
      },
    ],
    [
      "a new video with no source",
      {
        "pages[0].sections[0]~from": "new",
        "pages[0].sections[0]~type": "video",
        "pages[0].sections[0]~variant": "upload",
      },
    ],
  ])("refuses a tampered post: %s", (_, fill) => {
    const siteFile = site(FULL);

    expect(
      readRows(
        siteFile,
        pageOf(siteFile, ""),
        post(listHtml(siteFile, ""), fill),
      ),
    ).toBeUndefined();
  });

  it.each([
    "up:pages[0].sections[0]",
    "down:pages[0].sections[6]",
    "remove:pages[0].sections[7]",
    "remove:pages[1].sections[0]",
    "up:pages[0].sections",
    "remove-confirmed:pages[0].sections[0].heading",
    "delete:pages[0].sections[0]",
    "up:pages[0].sections[0].__proto__",
    "add:pages[0].sections[0].items",
  ])("refuses a button the form doesn't draw: %s", (intent) => {
    const siteFile = site(FULL);
    const page = pageOf(siteFile, "");
    const form = post(listHtml(siteFile, ""));
    const read = rowsOf(siteFile, "", form);

    const wanted = readListIntent(intent, page, read.length);
    const change =
      wanted === undefined ||
      wanted.kind === "save" ||
      wanted.kind === "overwrite"
        ? undefined
        : changeRows(siteFile, page, read, wanted, form);

    expect(change).toBeUndefined();
  });
});

describe("removing a section", () => {
  it("asks first, and removes only when confirmed", () => {
    const siteFile = site(FULL);

    const asked = press(siteFile, "", "remove:pages[0].sections[5]");
    const kept = press(siteFile, "", "keep");
    const removed = changed(
      press(siteFile, "", "remove-confirmed:pages[0].sections[5]"),
    );

    expect(asked).toMatchObject({ confirm: 5 });
    expect(changed(asked)).toHaveLength(7);
    expect(changed(kept)).toHaveLength(7);
    expect(removed.map((row) => row.type)).not.toContain("gallery");
    expect(sectionsNote(siteFile, pageOf(siteFile, ""), removed)).toBe(
      "Removed a gallery section from /",
    );
  });

  it("draws the question with a second button, so it works without JavaScript", () => {
    const siteFile = site(FULL);
    const rows = changed(press(siteFile, "", "remove:pages[0].sections[5]"));

    const markup = listHtml(siteFile, "", rows, { confirm: 5 });

    expect(markup).toContain('value="remove-confirmed:pages[0].sections[5]"');
    expect(markup).toContain(">Yes, remove it<");
    expect(markup).toContain(">Keep it<");
  });

  it("refuses to remove a page's only section", () => {
    const siteFile = site("examples/minimal.json");

    expect(
      press(siteFile, "", "remove-confirmed:pages[0].sections[0]"),
    ).toEqual({
      error: {
        path: "pages[0].sections[0]",
        message:
          "A page needs at least one section. Add another before removing this one.",
      },
    });
  });

  it("refuses to remove the last quote form while the main button asks for a quote", () => {
    const siteFile = site(CLOVERMINT);

    expect(
      press(siteFile, "quote", "remove-confirmed:pages[1].sections[0]"),
    ).toEqual({
      error: { path: "pages[1].sections[0]", message: QUOTE_MESSAGE },
    });
  });

  it("refuses to hide the last quote form while the main button asks for a quote", () => {
    const siteFile = site(CLOVERMINT);
    const page = pageOf(siteFile, "quote");

    const rows = rowsOf(
      siteFile,
      "quote",
      post(listHtml(siteFile, "quote"), {
        "pages[1].sections[0].hidden": "on",
      }),
    );

    expect(Object.fromEntries(checkRows(siteFile, page, rows))).toEqual({
      "pages[1].sections[0].hidden": QUOTE_MESSAGE,
    });
  });

  it("lets a quote form go when the main button asks for something else", () => {
    const siteFile = { ...site(CLOVERMINT), primary_action: "call" };

    const rows = changed(
      press(siteFile, "quote", "remove-confirmed:pages[1].sections[0]"),
    );

    expect(rows.map((row) => row.type)).not.toContain("quote_form");
  });

  it("links the quote refusal to the main button", () => {
    const siteFile = site(CLOVERMINT);
    const part = structurePart(siteFile, "sections:quote");
    if (part.kind !== "sections") throw new Error("not a section list");
    const state = sectionsState(
      siteFile,
      part,
      VERSION,
      undefined,
      new Map([["pages[1].sections[0]", QUOTE_MESSAGE]]),
    );

    const markup = structureHtml(siteFile, "sections:quote", state);

    expect(markup).toContain('href="/sites/x?part=action"');
    expect(markup).toContain("Change the main button");
  });
});

/** Every string in a value, with where it is. */
function strings(value: Json, path = ""): [string, string][] {
  if (typeof value === "string") return [[path, value]];
  if (Array.isArray(value))
    return (value as readonly Json[]).flatMap((entry, index) =>
      strings(entry, `${path}[${String(index)}]`),
    );
  if (isRecord(value)) {
    if (isPlaceholder(value)) return [];
    return Object.entries(value).flatMap(([key, entry]) =>
      strings(entry, `${path}.${key}`),
    );
  }
  return [];
}

const ADDS = [...SECTION_TYPES.values()].flatMap((kind) =>
  kind.layouts.flatMap((layout) =>
    (kind.type === "video" ? ["file", "link"] : [undefined]).map(
      (variant) => [kind.type, layout.id, variant] as const,
    ),
  ),
);

describe("a new section", () => {
  it.each(ADDS)(
    "%s (%s, %s) starts with no text but placeholders",
    (type, layout, variant) => {
      const kind = SECTION_TYPES.get(type);
      if (kind === undefined) throw new Error(`no ${type}`);
      const siteFile = site(FULL);
      const page = pageOf(siteFile, "contact");
      const row: Row = {
        from: null,
        type,
        layout,
        hidden: false,
        variant,
        content: startSection({ kind, layout, variant }),
      };

      const [section] = sectionsToSave(siteFile, page, [row]);
      const texts = strings(section ?? null).filter(
        ([path]) => ![".id", ".type", ".layout"].includes(path),
      );

      // Anything else is empty: a value the team must give before it saves.
      expect(
        texts.every(([, value]) => value === "" || value === variant),
      ).toBe(true);
      expect(section).toMatchObject({ type, layout });
      expect(needsInput({ kind, layout, variant }).length > 0).toBe(
        texts.some(([, value]) => value === ""),
      );
    },
  );

  it("gives each required text that may wait a placeholder naming what to write", () => {
    const kind = SECTION_TYPES.get("faq");
    if (kind === undefined) throw new Error("no faq");

    const start = startSection({
      kind,
      layout: "accordion",
      variant: undefined,
    });

    expect(start).toEqual({
      type: "faq",
      layout: "accordion",
      heading: {
        placeholder: true,
        note: "Write the heading for this FAQ section.",
      },
      items: [
        {
          from: null,
          value: {
            question: {
              placeholder: true,
              note: "Write the question for item 1 in this FAQ section.",
            },
            answer: {
              placeholder: true,
              note: "Write the answer for item 1 in this FAQ section.",
            },
          },
        },
      ],
    });
  });

  it.each([
    ["reviews", ["items"]],
    ["gallery", ["media_ids"]],
    ["before_after", ["pairs"]],
    ["faq", []],
    ["team", []],
    ["location", []],
  ])("asks the team for what can't wait: %s", (type, keys) => {
    const kind = SECTION_TYPES.get(type);
    if (kind === undefined) throw new Error(`no ${type}`);

    expect(
      needsInput({
        kind,
        layout: kind.layouts[0]?.id ?? "",
        variant: undefined,
      }),
    ).toEqual(keys);
  });

  it("is added at the chosen place and saved with its own id", () => {
    const siteFile = site(FULL);
    const page = pageOf(siteFile, "contact");

    const rows = changed(
      press(siteFile, "contact", "add-section", undefined, {
        new_section: "faq:two_column",
        new_section_at: "1",
      }),
    );
    const saved = savedSections(saveOf(siteFile, "contact", rows), page);

    expect(rows[1]?.from).toBeNull();
    expect(saved[1]).toMatchObject({
      id: "faq-2",
      type: "faq",
      layout: "two_column",
    });
    expect(sectionsNote(siteFile, page, rows)).toBe(
      "Added an FAQ section to /contact",
    );
  });

  it("keeps its type and layout through the next post", () => {
    const siteFile = site(FULL);
    const rows = changed(
      press(siteFile, "contact", "add-section", undefined, {
        new_section: "cta_band:inset",
      }),
    );

    const again = rowsOf(
      siteFile,
      "contact",
      post(listHtml(siteFile, "contact", rows)),
    );

    expect(again.at(-1)).toMatchObject({
      from: null,
      type: "cta_band",
      layout: "inset",
    });
  });

  it("is saved with the review the team typed, and nothing else", () => {
    const siteFile = site(FULL);
    const rows = changed(
      press(siteFile, "contact", "add-section", undefined, {
        new_section: "reviews:grid",
      }),
    );
    const at = "pages[1].sections[9].items[0]";
    const markup = listHtml(siteFile, "contact", rows);

    const read = readRows(
      siteFile,
      pageOf(siteFile, "contact"),
      post(markup, {
        [`${at}.reviewer_name`]: "Ada Fictional",
        [`${at}.text`]: "Came the same day.",
        [`${at}.source`]: "google",
      }),
    );
    const section = savedSections(
      saveOf(siteFile, "contact", read?.rows ?? []),
      pageOf(siteFile, "contact"),
    ).at(-1);

    for (const field of [
      "reviewer_name",
      "text",
      "source",
      "rating",
      "source_url",
    ]) {
      expect(markup).toContain(`name="${at}.${field}"`);
    }
    expect(read?.errors.size).toBe(0);
    expect(own(section ?? {}, "items")).toEqual([
      {
        reviewer_name: "Ada Fictional",
        text: "Came the same day.",
        source: "google",
      },
    ]);
  });

  it("can't be saved without its review", () => {
    const siteFile = site(FULL);
    const rows = changed(
      press(siteFile, "contact", "add-section", undefined, {
        new_section: "reviews:grid",
      }),
    );

    const read = readRows(
      siteFile,
      pageOf(siteFile, "contact"),
      post(listHtml(siteFile, "contact", rows)),
    );

    expect([...(read?.errors.keys() ?? [])]).toEqual([
      "pages[1].sections[9].items[0].reviewer_name",
      "pages[1].sections[9].items[0].text",
      "pages[1].sections[9].items[0].source",
    ]);
  });

  it("adds another review in the new section without saving", () => {
    const siteFile = site(FULL);
    const rows = changed(
      press(siteFile, "contact", "add-section", undefined, {
        new_section: "reviews:grid",
      }),
    );

    const more = changed(
      press(siteFile, "contact", "add:pages[1].sections[9].items", rows),
    );

    expect(own(more.at(-1)?.content ?? {}, "items")).toHaveLength(2);
  });

  it("refuses a section the site doesn't offer", () => {
    const siteFile = site(CLOVERMINT);

    expect(
      press(siteFile, "", "add-section", undefined, {
        new_section: "location:split",
      }),
    ).toEqual({
      error: { path: "new_section", message: "Choose a section to add." },
    });
  });
});

describe("what can be added", () => {
  const offered = (siteFile: JsonObject, type: string) =>
    addGroups(siteFile).find((group) => group.type === type);

  it("never offers a location to a business that only travels", () => {
    expect(offered(site(CLOVERMINT), "location")?.options).toEqual([]);
    expect(offered(site(CLOVERMINT), "location")?.unavailable).toContain(
      "goes to its customers",
    );
    expect(offered(site(FULL), "location")?.options.length).toBeGreaterThan(0);
  });

  it("offers a booking section only with a booking link", () => {
    expect(offered(site("copperlark-plumbing"), "booking")?.options).toEqual(
      [],
    );
    expect(offered(site(FULL), "booking")?.options.length).toBeGreaterThan(0);
  });

  it("offers photo sections only when the site has the photos", () => {
    const minimal = site("examples/minimal.json");

    for (const type of ["gallery", "video", "before_after"]) {
      expect(offered(minimal, type)?.options).toEqual([]);
    }
    expect(offered(site(FULL), "before_after")?.options.length).toBeGreaterThan(
      0,
    );
  });

  it("says what a reviews or team section needs from the team", () => {
    expect(offered(site(FULL), "reviews")?.hint).toContain(
      "exactly as published",
    );
    expect(offered(site(FULL), "team")?.hint).toBe(
      "Add people only as the business names them.",
    );
  });

  it("reads only a choice it offers", () => {
    expect(readAddChoice(site(FULL), "faq:accordion")?.kind.type).toBe("faq");
    expect(readAddChoice(site(FULL), "faq:grid")).toBeUndefined();
    expect(readAddChoice(site(FULL), "__proto__:x")).toBeUndefined();
    expect(readAddChoice(site(CLOVERMINT), "location:card")).toBeUndefined();
  });
});

describe("a new section's id", () => {
  it("is its type, or the first numbered one not used", () => {
    expect(newSectionId("cta_band", new Set())).toBe("cta-band");
    expect(newSectionId("faq", new Set(["faq"]))).toBe("faq-2");
    expect(newSectionId("faq", new Set(["faq", "faq-2"]))).toBe("faq-3");
  });

  it("never repeats an id the page draws itself", () => {
    for (const id of RESERVED_IDS) {
      expect(newSectionId(id, new Set())).toBe(`${id}-2`);
    }
  });

  /** New rows of a type, after the page's saved ones. */
  function adding(
    siteFile: JsonObject,
    page: PageRef,
    type: string,
    count: number,
  ) {
    const kind = SECTION_TYPES.get(type);
    if (kind === undefined) throw new Error(`no ${type}`);
    const layout = kind.layouts[0]?.id ?? "";
    const kept = savedSections(siteFile, page).map((section, index): Row => ({
      from: index,
      type: own(section, "type") as string,
      layout: own(section, "layout") as string,
      hidden: own(section, "hidden") === true,
      variant: undefined,
      content: null,
    }));
    const added = Array.from({ length: count }, (): Row => ({
      from: null,
      type,
      layout,
      hidden: false,
      variant: undefined,
      content: startSection({ kind, layout, variant: undefined }),
    }));
    return sectionsToSave(siteFile, page, [...kept, ...added])
      .slice(-count)
      .map((section) => own(section as JsonObject, "id"));
  }

  it("counts a hidden section's id, and the other new sections'", () => {
    const full = site(FULL);
    const page = pageOf(full, "");
    const siteFile = withSections(
      full,
      page,
      savedSections(full, page).map((section, index) =>
        index === 0 ? { ...section, id: "cta-band", hidden: true } : section,
      ),
    );

    expect(adding(siteFile, page, "cta_band", 2)).toEqual([
      "cta-band-2",
      "cta-band-3",
    ]);
  });

  it("counts the ids on other pages", () => {
    const siteFile = site(FULL);

    // The contact page's FAQ is "faq".
    expect(adding(siteFile, pageOf(siteFile, ""), "faq", 1)).toEqual(["faq-2"]);
  });

  it("stays the same once saved, whatever moves", () => {
    const siteFile = site(FULL);
    const added = changed(
      press(siteFile, "contact", "add-section", undefined, {
        new_section: "faq:accordion",
        new_section_at: "",
      }),
    );
    const saved = saveOf(siteFile, "contact", added);

    const moved = changed(press(saved, "contact", "up:pages[1].sections[9]"));
    const again = savedSections(
      saveOf(saved, "contact", moved),
      pageOf(saved, "contact"),
    );

    expect(again.map((section) => own(section, "id"))).toContain("faq-2");
    expect(own(again[8] ?? {}, "id")).toBe("faq-2");
  });
});
