// @vitest-environment jsdom
/**
 * What each form does when the API is down at Save (#114), with JavaScript
 * on: the real forms on the real server actions, with only the membership
 * check, the API's services and Next's own functions stood in for.
 *
 * `server.test.ts` covers the same with JavaScript off, page and all.
 */
import type { ReactElement } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EMPTY_VERSION_FORM } from "../lib/site-forms.ts";
import { UNOPENED_INTAKE, firstValues, rowsFor } from "../lib/intake-form.ts";
import type * as Pack from "../lib/pack.ts";
import type { PartState } from "../lib/answer.ts";
import { calledWithScripts, drawingOf } from "../lib/answer.ts";
import { OPENED_NAME } from "../lib/opened-field.ts";
import { openedText } from "../lib/opened.ts";
import { pack, unpack } from "../lib/pack.ts";
import type { JsonObject } from "../lib/site-editor/schema.ts";
import { openState, partFor } from "../lib/site-editor/state.ts";
import {
  OVERSIZED_PART,
  oversized,
  site,
} from "../lib/site-editor/testing.tsx";
import { openStructure } from "../lib/structure/state.ts";
import { VERSION, structurePart } from "../lib/structure/testing.tsx";

import { ClientForm } from "./client-form.tsx";
import { IntakeForm } from "./intake-form.tsx";
import { SiteEditorForm } from "./site-editor/site-editor-form.tsx";
import { SiteForm } from "./site-form.tsx";
import { SiteVersionForm } from "./site-version-form.tsx";
import { StructureForm } from "./structure/structure-form.tsx";

const ID = "0b6a2f1e-9c3d-4e5f-8a7b-6c5d4e3f2a1b";
const NEXT_VERSION = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const DOWN = { kind: "api-unreachable" } as const;
const PROBLEM = <p>The problem alone</p>;
const FILE = site("examples/full.json");

type Call = (...args: unknown[]) => Promise<unknown>;

interface Fake {
  /** Whether the membership check passes. */
  readonly gate: { ok: boolean };
  /** The page's path, as the proxy gives it. */
  path: string;
  /** The API's answers, by service. */
  services: Partial<Record<string, Call>>;
  readonly calls: {
    readonly name: string;
    readonly args: readonly unknown[];
  }[];
  readonly revalidated: string[];
}

const fake = vi.hoisted<Fake>(() => ({
  gate: { ok: true },
  path: "/",
  services: {},
  calls: [],
  revalidated: [],
}));

vi.mock("next/cache", () => ({
  revalidatePath: (path: string) => fake.revalidated.push(path),
}));
/** The decoder, watched: an action must never read a packed drawing. */
vi.mock("../lib/pack.ts", async (original) => {
  const real = await original<typeof Pack>();
  return { ...real, unpack: vi.fn(real.unpack) };
});
vi.mock("next/navigation", () => ({
  redirect: (to: string): never => {
    throw new Error(`redirect ${to}`);
  },
  notFound: (): never => {
    throw new Error("not found");
  },
}));
vi.mock("../lib/member.ts", () => ({
  requireMember: () =>
    Promise.resolve(
      fake.gate.ok
        ? { ok: true, path: fake.path, member: { user_id: "member-a" } }
        : { ok: false, path: fake.path, failure: { kind: "api-unreachable" } },
    ),
}));
vi.mock("../lib/services.ts", () => ({
  shown: (failure: unknown) => Promise.resolve(failure),
  teamServices: () =>
    Promise.resolve(
      new Proxy(
        {},
        {
          get: (_, name: string) =>
            name === "then"
              ? undefined
              : (...args: unknown[]) => {
                  fake.calls.push({ name, args });
                  const answer = fake.services[name];
                  if (answer === undefined) throw new Error(`no ${name}`);
                  return answer(...args);
                },
        },
      ),
    ),
}));

const { createClient } = await import("../app/(team)/clients/new/actions.ts");
const { createSite } =
  await import("../app/(team)/clients/[clientId]/actions.ts");
const { saveIntake } =
  await import("../app/(team)/clients/[clientId]/intake/edit/actions.ts");
const { saveContent, saveStructure, saveVersion } =
  await import("../app/(team)/sites/[siteId]/actions.ts");

const down: Call = () => Promise.resolve({ ok: false, failure: DOWN });
const conflict: Call = () =>
  Promise.resolve({
    ok: false,
    failure: {
      kind: "problem",
      problem: {
        code: "site_version.conflict",
        status: 409,
        errors: [],
      },
    },
  });
const loads: Call = () =>
  Promise.resolve({
    ok: true,
    data: { id: VERSION, number: 1, site_file: structuredClone(FILE) },
  });

const contrast: Call = () =>
  Promise.resolve({
    ok: true,
    data: { palette_allowed: true, primary: null },
  });
/** The API's answers up to a save, for any part of a site. */
const LOADED = { getSiteVersion: loads, checkThemeContrast: contrast };

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fake.gate.ok = true;
  fake.path = `/sites/${ID}?part=business`;
  fake.calls.length = 0;
  fake.services = {};
  fake.revalidated.length = 0;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
});

function mount(form: ReactElement): void {
  act(() => {
    root.render(form);
  });
}

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** Fills a field as a person does: a choice, a radio, a box, or typing. */
function fill(fields: Readonly<Record<string, string | boolean>>): void {
  for (const [name, value] of Object.entries(fields)) {
    const controls = [
      ...container.querySelectorAll<Control>("input, select, textarea"),
    ].filter((control) => control.name === name);
    if (controls.length === 0) throw new Error(`no field ${name}`);
    for (const control of controls) {
      if (control instanceof HTMLInputElement && control.type === "radio") {
        control.checked = control.value === value;
      } else if (typeof value === "boolean") {
        (control as HTMLInputElement).checked = value;
      } else {
        control.value = value;
        if (control.value !== value)
          throw new Error(`${name} can't be ${value}`);
      }
    }
  }
}

/** Everything the form would post now: every control, as it stands. */
function posted(): string[] {
  const form = container.querySelector("form");
  if (form === null) throw new Error("no form");
  return [...new FormData(form)].map(
    ([name, value]) => `${name}=${typeof value === "string" ? value : "file"}`,
  );
}

async function save(): Promise<void> {
  const button = container.querySelector<HTMLButtonElement>(
    "button[type=submit][value=save], button[type=submit]:not([value])",
  );
  if (button === null) throw new Error("no save button");
  await act(async () => {
    button.click();
    // The version form reads its file, which takes more than one turn.
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

/** A part's form as its page opens it, and the version it is given to carry. */
function content(key: string, file: JsonObject = FILE) {
  const part = partFor(file, key);
  if (part === undefined) throw new Error(`no part ${key}`);
  const from = { siteId: ID, versionId: VERSION, part: key };
  return {
    initial: openState(file, part, VERSION),
    opened: openedText(from, file),
  };
}

function structure(key: string, file: JsonObject = FILE) {
  const from = { siteId: ID, versionId: VERSION, part: key };
  return {
    initial: openStructure(file, structurePart(file, key), VERSION),
    opened: openedText(from, file),
  };
}

const editorProps = { siteId: ID, newestHref: "/sites/x", postTo: "/sites/x" };

interface Case {
  readonly what: string;
  readonly form: ReactElement;
  readonly typed: Readonly<Record<string, string | boolean>>;
  /** The service that saves, and a service called before it, if any. */
  readonly saves: string;
  readonly loads?: string;
  /** What the save must hold, once the API is back. */
  readonly stored: readonly string[];
}

const CASES: readonly Case[] = [
  {
    what: "a new client",
    form: <ClientForm action={createClient} postTo="/clients/new" />,
    typed: {
      name: "Fernbrook Gutters",
      business_kind: "food",
      status: "active",
      phone: "+15555550123",
      notes: "First line\nSecond line",
    },
    saves: "createClient",
    stored: ["Fernbrook Gutters", "food", "active", "Second line"],
  },
  {
    what: "a new site",
    form: <SiteForm clientId={ID} action={createSite} postTo="/clients/x" />,
    typed: { name: "Summer site" },
    saves: "createSite",
    stored: ["Summer site"],
  },
  {
    what: "the intake",
    form: (
      <IntakeForm
        action={saveIntake}
        initial={{
          ...UNOPENED_INTAKE,
          values: firstValues({
            name: "Fernbrook Gutters",
            business_kind: "home_services",
          }),
          rows: rowsFor(undefined, false),
          base: VERSION,
        }}
        clientId={ID}
        version={1}
        postTo="/clients/x/intake/edit"
      />
    ),
    typed: {
      "business.kind": "food",
      "business.serves": "both",
      package: "business_site",
      "contact.booking_url.none": true,
      "business.service_areas": "Larkmoor\nPenny Hill",
      notes: "Closed in August",
    },
    saves: "saveIntake",
    stored: ["food", "both", "business_site", "Penny Hill", "Closed in August"],
  },
  {
    what: "a site's business",
    form: (
      <SiteEditorForm
        action={saveContent}
        {...content("business")}
        {...editorProps}
      />
    ),
    typed: { "business.trade": "typed trade", "business.kind": "food" },
    loads: "getSiteVersion",
    saves: "saveSiteVersion",
    stored: ["typed trade", '"kind":"food"'],
  },
  {
    what: "a page's words",
    form: (
      <SiteEditorForm
        action={saveContent}
        {...content("page:")}
        {...editorProps}
      />
    ),
    typed: { "pages[0].nav_label": "Typed label" },
    loads: "getSiteVersion",
    saves: "saveSiteVersion",
    stored: ["Typed label"],
  },
  {
    what: "the look",
    form: (
      <StructureForm
        action={saveStructure}
        {...structure("look")}
        {...editorProps}
        actionHref="/sites/x"
      />
    ),
    typed: { "theme.motion": "none" },
    loads: "getSiteVersion",
    saves: "saveSiteVersion",
    stored: ['"motion":"none"'],
  },
  {
    what: "the main button",
    form: (
      <StructureForm
        action={saveStructure}
        {...structure("action")}
        {...editorProps}
        actionHref="/sites/x"
      />
    ),
    typed: { primary_action: "call" },
    loads: "getSiteVersion",
    saves: "saveSiteVersion",
    stored: ['"primary_action":"call"'],
  },
  {
    what: "a page's sections",
    form: (
      <StructureForm
        action={saveStructure}
        {...structure("sections:contact")}
        {...editorProps}
        actionHref="/sites/x"
      />
    ),
    typed: { "pages[1].sections[3].hidden": true, new_section_at: "1" },
    loads: "getSiteVersion",
    saves: "saveSiteVersion",
    stored: ['"hidden":true'],
  },
];

/** The alert, which every failure shows. */
function alert(): string {
  return container.querySelector("[role=alert]")?.textContent ?? "";
}

describe("a save while the API is down", () => {
  it.each(CASES)(
    "keeps $what as typed when membership can't be checked, asks the API nothing, and saves it once back",
    async ({ form, typed, saves, loads: load, stored }) => {
      mount(form);
      fill(typed);
      const before = posted();

      fake.gate.ok = false;
      await save();
      expect(alert()).not.toBe("");
      expect(posted()).toEqual(before);
      // Twice, so that an answer is itself enough to draw the next one from.
      await save();
      expect(posted()).toEqual(before);
      expect(fake.calls).toEqual([]);
      expect(fake.revalidated).toEqual([]);

      fake.gate.ok = true;
      fake.services = {
        ...(load !== undefined && LOADED),
        [saves]: down,
      };
      await save();
      const sent = fake.calls.filter(({ name }) => name === saves);
      expect(sent).toHaveLength(1);
      const text = JSON.stringify(sent[0]?.args);
      for (const value of stored)
        expect(text).toContain(value.replaceAll("\n", "\\n"));
      expect(posted()).toEqual(before);
    },
  );

  it.each(CASES.filter((one) => one.loads !== undefined))(
    "keeps $what as typed when the opened version can't be read",
    async ({ form, typed, loads: load = "" }) => {
      mount(form);
      fill(typed);
      const before = posted();

      fake.services = { [load]: down };
      await save();
      expect(alert()).not.toBe("");
      expect(posted()).toEqual(before);
      expect(fake.calls.map(({ name }) => name)).toEqual([load]);
    },
  );

  it("keeps a version's note and the version it is based on, and says to choose the file again", async () => {
    mount(
      <SiteVersionForm
        siteId={ID}
        base={VERSION}
        action={saveVersion}
        postTo="/sites/x"
      />,
    );
    fill({ note: "Typed note" });
    const before = posted();

    fake.gate.ok = false;
    await save();
    expect(posted()).toEqual(before);
    const file = container.querySelector("#site-file");
    const described = (file?.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent);
    expect(described.join(" ")).toContain("choose it again");
    expect(fake.calls).toEqual([]);
  });
});

describe("a stale save when the API goes down before the newest version is read", () => {
  it.each(CASES.filter((one) => one.loads !== undefined))(
    "keeps $what on the page: it isn't drawn again",
    async ({ form, typed, saves }) => {
      mount(form);
      fill(typed);
      const before = posted();

      fake.services = { ...LOADED, [saves]: conflict, getSite: down };
      await save();
      expect(alert()).not.toBe("");
      expect(posted()).toEqual(before);
      expect(fake.revalidated).toEqual([]);

      fake.services.getSite = () =>
        Promise.resolve({
          ok: true,
          data: {
            current_version: {
              id: NEXT_VERSION,
              number: 2,
              saved_at: "2026-01-02T03:04:05Z",
            },
          },
        });
      await save();
      expect(fake.revalidated).toEqual([`/sites/${ID}`]);
    },
  );
});

describe("a version a browser made up", () => {
  it.each(["page:", "sections:contact", "action", "look", "business"])(
    "is never what a save of %s is built on, nor sent to the API",
    async (key) => {
      const isContent = partFor(FILE, key) !== undefined;
      const sentinel = {
        ...FILE,
        business: {
          ...(FILE.business as JsonObject),
          booking_url: "https://forged.example/",
        },
        pages: (FILE.pages as readonly JsonObject[]).map((page) => ({
          ...page,
          nav_label: "Forged label",
        })),
      };
      const { opened } = isContent
        ? content(key, sentinel)
        : structure(key, sentinel);
      const forged = opened?.replaceAll(
        "Fictional Falls Plumbing Co.",
        "Forged Name",
      );
      if (forged === undefined) throw new Error("nothing forged");
      mount(
        isContent ? (
          <SiteEditorForm
            action={saveContent}
            {...content(key)}
            {...editorProps}
          />
        ) : (
          <StructureForm
            action={saveStructure}
            {...structure(key)}
            {...editorProps}
            actionHref="/sites/x"
          />
        ),
      );
      const element = container.querySelector("form");
      if (element === null) throw new Error("no form");
      const form = new FormData(element);
      form.set("intent", "save");
      // Everywhere a post could have one.
      form.set(OPENED_NAME, forged);
      fake.services = { ...LOADED, saveSiteVersion: down };
      await (isContent
        ? saveContent({ ...content(key).initial, opened: forged }, form)
        : saveStructure({ ...structure(key).initial, opened: forged }, form));

      expect(fake.calls[0]?.name).toBe("getSiteVersion");
      const last = fake.calls.at(-1);
      expect(last?.name).toBe("saveSiteVersion");
      const body = last?.args[1] as {
        readonly base_version_id: string;
        readonly site_file: JsonObject;
      };
      expect(body.base_version_id).toBe(VERSION);
      expect(JSON.stringify(body)).not.toMatch(/forged/i);
      expect(body.site_file.media).toEqual(FILE.media);
      expect(body.site_file.pages).toHaveLength(
        (FILE.pages as readonly unknown[]).length,
      );
    },
  );

  it.each(["business", "page:", "sections:contact", "action", "look"])(
    "and a made-up state change no answer to a post of %s, whatever they hold",
    async (key) => {
      const isContent = partFor(FILE, key) !== undefined;
      const { initial, opened = "" } = isContent
        ? content(key)
        : structure(key);
      const state: PartState = initial;
      mount(
        isContent ? (
          <SiteEditorForm
            action={saveContent}
            {...content(key)}
            {...editorProps}
          />
        ) : (
          <StructureForm
            action={saveStructure}
            {...structure(key)}
            {...editorProps}
            actionHref="/sites/x"
          />
        ),
      );
      const element = container.querySelector("form");
      if (element === null) throw new Error("no form");
      const other = {
        ...state,
        part: "media",
        base: NEXT_VERSION,
        label: "Planted",
        opened: opened.replaceAll(ID, NEXT_VERSION),
      };
      const plant = {
        ...state,
        site: NEXT_VERSION,
        site_id: NEXT_VERSION,
        part: other.part,
        base: other.base,
        label: other.label,
        opened: other.opened,
        answered: true,
        saved: 99,
        conflict: { id: NEXT_VERSION, number: 9, savedAt: "x" },
        with_scripts: "1",
      };
      const bare = Object.fromEntries(
        Object.entries(plant).filter(([name]) => !/^(tree|view)$/.test(name)),
      );
      const HOSTILE = [
        { ...plant, padding: "x".repeat(200_000) },
        // What an answer of ours about another site, part and version holds.
        { ...bare, saved: undefined, drawing: pack(drawingOf(other)) },
        { ...bare, drawing: ["drawing/1", 0, [], [], [-1]] },
      ];
      /** The answer, and what the API was asked. */
      const ask = async (previous: unknown, scripts: boolean) => {
        const form = new FormData(element);
        form.set("intent", "save");
        fake.calls.length = 0;
        const act = isContent ? saveContent : saveStructure;
        const answer = await (scripts
          ? calledWithScripts((_, sent) => act(previous, sent))(state, form)
          : act(previous, form));
        return structuredClone({ answer, calls: fake.calls });
      };

      vi.mocked(unpack).mockClear();
      for (const ok of [true, false]) {
        fake.gate.ok = ok;
        fake.services = { ...LOADED, saveSiteVersion: down };
        for (const scripts of [true, false]) {
          const empty = await ask({}, scripts);
          for (const hostile of HOSTILE)
            expect(await ask(hostile, scripts)).toEqual(empty);
          expect(JSON.stringify(empty)).toContain("api-unreachable");
          expect(JSON.stringify(empty)).not.toContain("Planted");
          expect("tree" in empty.answer || "view" in empty.answer).toBe(
            scripts,
          );
          expect("drawing" in empty.answer).toBe(!scripts);
        }
      }
      expect(unpack).not.toHaveBeenCalled();
    },
  );

  it("for another site leaves no form: the page says what you typed is lost, and links back", async () => {
    mount(
      <SiteEditorForm
        action={saveContent}
        {...content("business")}
        {...editorProps}
      />,
    );
    fill({ "business.trade": "typed trade" });

    fake.gate.ok = false;
    fake.path = `/sites/${NEXT_VERSION}`;
    await save();
    expect(container.querySelector("form")).toBeNull();
    expect(alert()).toContain("couldn't be kept");
    expect(container.querySelector("a")?.getAttribute("href")).toBe("/sites/x");
    expect(fake.calls).toEqual([]);
  });
});

describe("the version a form carries", () => {
  const field = () =>
    container.querySelector<HTMLInputElement>(`input[name="${OPENED_NAME}"]`);
  const editor = (given: ReturnType<typeof content>, newest = given.opened) => (
    <SiteEditorForm
      action={saveContent}
      initial={given.initial}
      opened={newest}
      {...editorProps}
    />
  );

  it("stays the form's own when the page moves on to a newer one", () => {
    const given = content("business");
    const newer = given.opened?.replace(VERSION, NEXT_VERSION);
    mount(editor(given));
    expect(field()?.value).toBe(given.opened);

    mount(editor(given, newer));
    expect(field()?.value).toBe(given.opened);
  });

  it("is posted once, and not repeated in an answer", async () => {
    const given = content("business");
    mount(editor(given));
    fake.gate.ok = false;
    await save();

    expect(posted().filter((one) => one.includes('"file":'))).toEqual([
      `${OPENED_NAME}=${given.opened ?? ""}`,
    ]);
  });

  it("is left out of a form too big for it, which says what was typed is lost, and never shows old values as typed", async () => {
    mount(editor(content(OVERSIZED_PART, oversized())));
    expect(field()).toBeNull();
    fill({ "pages[1].nav_label": "Typed label" });

    fake.gate.ok = false;
    await save();
    expect(container.querySelector("form")).toBeNull();
    expect(alert()).toContain(
      "Nothing was saved, and what you typed couldn't be kept.",
    );
    expect(fake.calls).toEqual([]);
  });
});

describe("a page that couldn't load", () => {
  const unloaded = { title: "Site", problem: PROBLEM };

  it("shows each form's stand-in, and no form, until a form has an answer", () => {
    for (const form of [
      <ClientForm key="1" action={createClient} unloaded={unloaded} />,
      <SiteForm
        key="2"
        clientId={ID}
        action={createSite}
        unloaded={unloaded}
      />,
      <IntakeForm
        key="3"
        action={saveIntake}
        initial={UNOPENED_INTAKE}
        clientId={ID}
        version={undefined}
        unloaded={unloaded}
      />,
      <SiteVersionForm
        key="4"
        siteId={ID}
        base={undefined}
        action={saveVersion}
        unloaded={unloaded}
      />,
      <SiteEditorForm
        key="5"
        action={saveContent}
        initial={{ kept: false }}
        {...editorProps}
        unloaded={unloaded}
      />,
      <StructureForm
        key="6"
        action={saveStructure}
        initial={{ kept: false }}
        {...editorProps}
        actionHref="/sites/x"
        unloaded={unloaded}
      />,
    ]) {
      mount(form);
      expect(container.innerHTML).toBe("<p>The problem alone</p>");
    }
    expect(EMPTY_VERSION_FORM).not.toHaveProperty("base");
  });
});
