import { describe, expect, it } from "vitest";

import {
  ISSUES_SHOWN,
  issuesFrom,
  readSiteForm,
  readVersionForm,
  SITE_FILE_MAX_BYTES,
} from "./site-forms";

const BASE = "c4b3a291-8f7e-4d6c-b5a4-93827160f5e4";

function versionForm(
  file: string | File | undefined,
  fields: Readonly<Record<string, string>> = {},
): FormData {
  const form = new FormData();
  if (file !== undefined) form.set("site_file", file);
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return form;
}

const json = (text: string): File =>
  new File([text], "site.json", { type: "application/json" });

describe("readSiteForm", () => {
  it("takes a name, trimmed", () => {
    const form = new FormData();
    form.set("name", "  Main site ");

    expect(readSiteForm(form)).toEqual({ ok: true, name: "Main site" });
  });

  it("asks for a name, and refuses a long one as typed, cut short", () => {
    const empty = new FormData();
    const long = new FormData();
    long.set("name", "x".repeat(250));

    expect(readSiteForm(empty)).toEqual({
      ok: false,
      state: { name: "", error: "Give the site a name." },
    });
    expect(readSiteForm(long)).toEqual({
      ok: false,
      state: { name: "x".repeat(200), error: "Use 200 characters or fewer." },
    });
  });
});

describe("readVersionForm", () => {
  it("reads the file as JSON, with its base and note", async () => {
    const read = await readVersionForm(
      versionForm(json('{"schema_version": 2}'), {
        base_version_id: BASE,
        note: " first cut ",
      }),
    );

    expect(read).toEqual({
      ok: true,
      save: {
        baseVersionId: BASE,
        siteFile: { schema_version: 2 },
        note: "first cut",
      },
    });
  });

  it("saves a site's first version on no base, with no note", async () => {
    const read = await readVersionForm(versionForm(json("{}")));

    expect(read.ok && read.save).toEqual({
      baseVersionId: null,
      siteFile: {},
      note: null,
    });
  });

  it.each<[string, string | File | undefined, string]>([
    ["no file", undefined, "Choose a site file to save."],
    ["text instead of a file", "{}", "Choose a site file to save."],
    ["an empty file", json(""), "Choose a site file to save."],
    [
      "not JSON",
      json("not json"),
      "This file isn't a site file: it must be JSON.",
    ],
    [
      "a JSON list",
      json("[]"),
      "This file isn't a site file: it must be JSON.",
    ],
    [
      "a JSON string",
      json('"x"'),
      "This file isn't a site file: it must be JSON.",
    ],
    [
      "too large",
      json(`{"x":"${"a".repeat(SITE_FILE_MAX_BYTES)}"}`),
      "This file is too large for a site file: the most is 200 KB.",
    ],
  ])("refuses %s", async (_name, file, message) => {
    const read = await readVersionForm(versionForm(file, { note: "kept" }));

    expect(read).toEqual({
      ok: false,
      state: { note: "kept", errors: { site_file: message } },
    });
  });

  it("refuses a long note, keeping what fits", async () => {
    const read = await readVersionForm(
      versionForm(json("{}"), { note: "n".repeat(600) }),
    );

    expect(read.ok ? undefined : read.state).toEqual({
      note: "n".repeat(500),
      errors: { note: "Use 500 characters or fewer." },
    });
  });
});

describe("issuesFrom", () => {
  it("names each place in the file, without the request's own prefix", () => {
    expect(
      issuesFrom([
        {
          location: "body.site_file.pages[0].slug",
          code: "site_file",
          message: "Use lower-case letters.",
        },
        { location: "body.site_file", code: "site_file", message: "Broken." },
      ]),
    ).toEqual(["pages[0].slug: Use lower-case letters.", "Broken."]);
  });

  it(`lists at most ${String(ISSUES_SHOWN)}`, () => {
    const many = Array.from({ length: 30 }, (_, index) => ({
      location: `body.site_file.pages[${String(index)}]`,
      code: "site_file",
      message: "Wrong.",
    }));

    expect(issuesFrom(many)).toHaveLength(ISSUES_SHOWN);
  });
});
