// @vitest-environment jsdom
/**
 * What each form shows after a server action answers, with JavaScript on.
 *
 * React resets a form after its action, so every field falls back to its
 * default: these mount the real forms, choose and type, press a real button,
 * and check that every field then holds what the answer holds. The answers
 * are built from the post with the functions the server actions use.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

import type { ReactElement } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ClientFormState } from "../lib/client-form.ts";
import { readClientForm } from "../lib/client-form.ts";
import { readText } from "../lib/forms.ts";
import type { IntakeFormState } from "../lib/intake-form.ts";
import {
  DAYS,
  firstValues,
  intakeToValues,
  readIntakeForm,
  rowsFor,
} from "../lib/intake-form.ts";
import { openDraft, readPost, siteToSave } from "../lib/site-editor/editor.ts";
import type { EditorState } from "../lib/site-editor/state.ts";
import {
  changedState,
  editorState,
  openState,
} from "../lib/site-editor/state.ts";
import { part, site } from "../lib/site-editor/testing.tsx";
import { readAction, siteWithAction } from "../lib/structure/action.ts";
import { readLook, siteWithLook } from "../lib/structure/look.ts";
import {
  changeRows,
  readListIntent,
  readRows,
  sectionsToSave,
  withSections,
} from "../lib/structure/sections.ts";
import type { StructureState } from "../lib/structure/state.ts";
import {
  actionState,
  lookState,
  openStructure,
  sectionsState,
} from "../lib/structure/state.ts";
import { VERSION, structurePart } from "../lib/structure/testing.tsx";

import { ClientForm } from "./client-form.tsx";
import { IntakeForm } from "./intake-form.tsx";
import { SiteEditorForm } from "./site-editor/site-editor-form.tsx";
import { StructureForm } from "./structure/structure-form.tsx";

const NEXT_VERSION = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const SITE_ID = "0b6a2f1e-9c3d-4e5f-8a7b-6c5d4e3f2a1b";
const CONFLICT = {
  id: NEXT_VERSION,
  number: 2,
  savedAt: "2026-01-02T03:04:05Z",
};
const FAILURE = {
  kind: "api-unreachable",
} as unknown as NonNullable<ClientFormState["failure"]>;

type Answer = "saved" | "refused" | "conflict";
const ANSWERS: readonly Answer[] = ["refused", "conflict", "saved"];

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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

function named(name: string): Control[] {
  const found = [
    ...container.querySelectorAll<Control>("input, select, textarea"),
  ].filter((control) => control.name === name);
  if (found.length === 0) throw new Error(`no field ${name}`);
  return found;
}

/** Fills fields as a person does: a choice, a radio, a box, or typing. */
function fill(fields: Readonly<Record<string, string | boolean>>): void {
  for (const [name, value] of Object.entries(fields)) {
    for (const control of named(name)) {
      if (control instanceof HTMLInputElement && control.type === "radio") {
        if (control.value === value) control.checked = true;
      } else if (typeof value === "boolean") {
        (control as HTMLInputElement).checked = value;
      } else {
        control.value = value;
        if (control.value !== value) {
          throw new Error(`${name} doesn't offer ${value}`);
        }
      }
    }
  }
}

/** What fields show now, in the shape `fill` takes. */
function shown(
  fields: Readonly<Record<string, string | boolean>>,
): Record<string, string | boolean | undefined> {
  return Object.fromEntries(
    Object.entries(fields).map(([name, value]) => {
      const controls = named(name);
      const [first] = controls;
      if (first instanceof HTMLInputElement && first.type === "radio") {
        const on = (controls as HTMLInputElement[]).find((one) => one.checked);
        return [name, on?.value];
      }
      return [
        name,
        typeof value === "boolean"
          ? (first as HTMLInputElement).checked
          : first?.value,
      ];
    }),
  );
}

async function press(intent?: string): Promise<void> {
  const button = [
    ...container.querySelectorAll<HTMLButtonElement>("button[type=submit]"),
  ].find((one) => intent === undefined || one.value === intent);
  if (button === undefined) throw new Error(`no button ${intent ?? ""}`);
  await act(async () => {
    button.click();
    await Promise.resolve();
  });
}

/** Everything the form would post now, as it stands on the page. */
function posted(): string[] {
  const form = container.querySelector("form");
  if (form === null) throw new Error("no form");
  return [...new FormData(form)].map(
    ([name, value]) => `${name}=${typeof value === "string" ? value : "file"}`,
  );
}

/** The same, for a page drawn afresh, as a reload would draw it. */
function postedAfresh(form: ReactElement): string[] {
  act(() => {
    root.unmount();
  });
  root = createRoot(container);
  mount(form);
  return posted();
}

describe("the new-client form", () => {
  const typed = {
    business_kind: "food",
    status: "active",
    notes: "First line\nSecond line",
  };

  it("keeps every choice after a refusal, and after the next one", async () => {
    const answers: ClientFormState[] = [];
    const action = (_: ClientFormState, form: FormData) => {
      const read = readClientForm(form);
      if (read.ok) throw new Error("expected a refusal");
      answers.push(read.state);
      return Promise.resolve(read.state);
    };
    mount(<ClientForm action={action} />);

    fill(typed);
    await press();
    expect(shown(typed)).toEqual(typed);

    const again = { ...typed, business_kind: "auto", status: "lead" };
    fill(again);
    await press();
    expect(answers).toHaveLength(2);
    expect(shown(again)).toEqual(again);
  });

  it("keeps every choice when the API can't be reached, and sends it next time", async () => {
    const sent: (string | undefined)[] = [];
    const action = (_: ClientFormState, form: FormData) => {
      const read = readClientForm(form);
      if (!read.ok) throw new Error("expected a client");
      sent.push(read.client.business_kind);
      return Promise.resolve({
        values: read.values,
        errors: {},
        failure: FAILURE,
      });
    };
    mount(<ClientForm action={action} />);

    fill({ ...typed, name: "Fernbrook Gutters" });
    await press();
    expect(shown(typed)).toEqual(typed);
    await press();
    expect(sent).toEqual(["food", "food"]);
  });
});

describe("the intake form", () => {
  const initial: IntakeFormState = {
    values: firstValues({
      name: "Fernbrook Gutters",
      business_kind: "home_services",
    }),
    errors: {},
    rows: rowsFor(undefined, false),
    base: "",
  };
  /** Open on Mondays only, or nothing known about the hours. */
  const hours = (known: boolean) => ({
    "hours.mon.opens": known ? "09:00" : "",
    "hours.mon.closes": known ? "17:00" : "",
    ...Object.fromEntries(
      DAYS.slice(1).map(([day]) => [`hours.${day}.closed`, known]),
    ),
  });
  const typed = {
    "business.kind": "food",
    "business.serves": "both",
    package: "business_site",
    "contact.booking_url.none": true,
    ...hours(true),
    "business.service_areas": "Larkmoor\nPenny Hill",
    notes: "Closed in August",
  };

  function reader(kind: () => Answer, answers: IntakeFormState[]) {
    return (_: IntakeFormState, form: FormData): Promise<IntakeFormState> => {
      const read = readIntakeForm(form);
      if (!read.ok) throw new Error(JSON.stringify(read.state.errors));
      const { values, rows, intake } = read;
      const base = { values, rows, errors: {}, base: VERSION };
      const which = kind();
      const answer: IntakeFormState =
        which === "refused"
          ? { ...base, errors: { notes: "Check this." } }
          : which === "conflict"
            ? { ...base, conflict: CONFLICT }
            : {
                values: intakeToValues(intake),
                rows: rowsFor(intake, false),
                errors: {},
                base: NEXT_VERSION,
                saved: { number: 2, missing: 1 },
              };
      answers.push(answer);
      return Promise.resolve(answer);
    };
  }

  it.each(ANSWERS)(
    "shows what was chosen after a %s answer, twice over",
    async (kind) => {
      const answers: IntakeFormState[] = [];
      const action = reader(() => kind, answers);
      const form = (state: IntakeFormState) => (
        <IntakeForm
          action={action}
          initial={state}
          clientId={SITE_ID}
          version={null}
        />
      );
      mount(form(initial));

      fill(typed);
      await press("save");
      expect(shown(typed)).toEqual(typed);

      const again = {
        ...typed,
        "business.kind": "auto",
        "business.serves": "on_site",
        package: "launch_page",
        "contact.booking_url.none": false,
        ...hours(false),
        "business.service_areas": "Larkmoor",
        notes: "",
      };
      fill(again);
      await press("save");
      expect(shown(again)).toEqual(again);

      const last = answers.at(-1);
      if (last === undefined) throw new Error("no answer");
      const now = posted();
      expect(now).toEqual(postedAfresh(form(last)));
    },
  );

  it("saves the same choice again when nothing is touched", async () => {
    const answers: IntakeFormState[] = [];
    mount(
      <IntakeForm
        action={reader(() => "saved", answers)}
        initial={initial}
        clientId={SITE_ID}
        version={null}
      />,
    );

    fill({ "business.kind": "food" });
    await press("save");
    await press("save");

    expect(answers.map(({ values }) => values["business.kind"])).toEqual([
      "food",
      "food",
    ]);
  });
});

describe("the content editor's form", () => {
  const full = site("clovermint-lawn-co");

  function reader(key: string, kind: () => Answer, answers: EditorState[]) {
    return (_: EditorState, form: FormData): Promise<EditorState> => {
      const which = part(full, key);
      const post = readPost(
        which,
        full,
        form,
        readText(form, "intent", 200).value,
      );
      if (post.kind === "unknown") throw new Error("unknown intent");
      let answer: EditorState;
      if (post.kind === "changed") {
        answer = changedState(full, which, VERSION, post);
      } else {
        const wanted = kind();
        if (post.errors.size > 0) {
          throw new Error(JSON.stringify([...post.errors]));
        }
        const typed = editorState(
          full,
          which,
          VERSION,
          post.draft,
          wanted === "refused"
            ? new Map([[which.path, "Check this."]])
            : undefined,
        );
        answer =
          wanted === "refused"
            ? typed
            : wanted === "conflict"
              ? { ...typed, conflict: CONFLICT }
              : {
                  ...openState(
                    siteToSave(full, which, post.draft),
                    which,
                    NEXT_VERSION,
                  ),
                  saved: 2,
                };
      }
      answers.push(answer);
      return Promise.resolve(answer);
    };
  }

  const form = (
    state: EditorState,
    action: ReturnType<typeof reader>,
  ): ReactElement => (
    <SiteEditorForm
      action={action}
      initial={state}
      siteId={SITE_ID}
      newestHref="/sites/x"
    />
  );

  /** Changes every dropdown and box, and one long text, of a part. */
  function changeAll(): Record<string, string | boolean> {
    const changed: Record<string, string | boolean> = {};
    for (const control of container.querySelectorAll<Control>(
      "select, input[type=checkbox], textarea",
    )) {
      if (control instanceof HTMLSelectElement) {
        const other = [...control.options].find(
          (option) => option.value !== control.value && option.value !== "",
        );
        if (other !== undefined) changed[control.name] = other.value;
      } else if (control instanceof HTMLInputElement) {
        if (!control.name.includes("~"))
          changed[control.name] = !control.checked;
      } else if (!control.name.includes("~")) {
        changed[control.name] = `${control.value} More.`.trim();
      }
    }
    fill(changed);
    return changed;
  }

  it.each(
    ANSWERS.flatMap((kind) =>
      ["business", "page:", "media"].map((key) => ({ kind, key })),
    ),
  )(
    "$key: shows what was chosen after a $kind answer, twice over",
    async ({ kind, key }) => {
      const answers: EditorState[] = [];
      const action = reader(key, () => kind, answers);
      mount(form(openState(full, part(full, key), VERSION), action));

      const first = changeAll();
      expect(Object.keys(first).length).toBeGreaterThan(0);
      await press("save");
      expect(shown(first)).toEqual(first);

      const second = changeAll();
      await press("save");
      expect(shown(second)).toEqual(second);

      const last = answers.at(-1);
      if (last === undefined) throw new Error("no answer");
      const now = posted();
      expect(now).toEqual(postedAfresh(form(last, action)));
    },
    30_000,
  );

  it("saves the same kind of business again when nothing is touched", async () => {
    const answers: EditorState[] = [];
    const which = part(full, "business");
    mount(
      form(
        editorState(full, which, VERSION, openDraft(full, which)),
        reader("business", () => "saved", answers),
      ),
    );

    fill({ "business.kind": "beauty" });
    await press("save");
    const once = posted();
    await press("save");

    expect(once).toContain("business.kind=beauty");
    expect(posted()).toContain("business.kind=beauty");
  });
});

describe("the structure controls' form", () => {
  const full = site("clovermint-lawn-co");

  function reader(key: string, kind: () => Answer, answers: StructureState[]) {
    return (_: StructureState, form: FormData): Promise<StructureState> => {
      const which = structurePart(full, key);
      const intent = readText(form, "intent", 200).value;
      const wanted = kind();
      const wrong = "Check this.";
      const save = (file: typeof full, typed: StructureState) =>
        wanted === "refused"
          ? typed
          : wanted === "conflict"
            ? { ...typed, conflict: CONFLICT }
            : { ...openStructure(file, which, NEXT_VERSION), saved: 2 };
      const local = wanted === "refused" ? wrong : undefined;
      let answer: StructureState;
      if (which.kind === "look") {
        const { values } = readLook(form);
        const typed = lookState(
          full,
          which,
          VERSION,
          values,
          local === undefined || intent === "refresh"
            ? undefined
            : new Map([["motion", local]]),
        );
        answer =
          intent === "refresh"
            ? { ...typed, status: "Showing the palettes." }
            : save(siteWithLook(full, values), typed);
      } else if (which.kind !== "sections") {
        const { value } = readAction(full, form);
        answer = save(
          siteWithAction(full, value),
          actionState(full, which, VERSION, value, local),
        );
      } else {
        const rows = readRows(full, which.page, form);
        if (rows === undefined) throw new Error("unread rows");
        const list = readListIntent(intent, which.page, rows.rows.length);
        if (list === undefined) throw new Error("unknown intent");
        if (list.kind !== "save" && list.kind !== "overwrite") {
          const change = changeRows(full, which.page, rows.rows, list, form);
          if (change === undefined || "error" in change) {
            throw new Error("the list didn't change");
          }
          answer = {
            ...sectionsState(full, which, VERSION, change.rows),
            status: change.status,
          };
        } else {
          answer = save(
            withSections(
              full,
              which.page,
              sectionsToSave(full, which.page, rows.rows),
            ),
            sectionsState(
              full,
              which,
              VERSION,
              rows.rows,
              local === undefined
                ? undefined
                : new Map([["pages[0].sections[0].layout", local]]),
            ),
          );
        }
      }
      answers.push(answer);
      return Promise.resolve(answer);
    };
  }

  const form = (
    state: StructureState,
    action: ReturnType<typeof reader>,
  ): ReactElement => (
    <StructureForm
      action={action}
      initial={state}
      siteId={SITE_ID}
      newestHref="/sites/x"
      actionHref="/sites/x?part=action"
    />
  );

  const open = (key: string) =>
    openStructure(full, structurePart(full, key), VERSION);

  /** Another value a dropdown or radio group offers, than the one it shows. */
  function other(name: string): string {
    const controls = named(name);
    const [first] = controls;
    const now = shown({ [name]: "" })[name];
    const offered =
      first instanceof HTMLSelectElement
        ? [...first.options].map((option) => option.value)
        : controls.map((control) => control.value);
    const found = offered.find((value) => value !== "" && value !== now);
    if (found === undefined) throw new Error(`${name} offers nothing else`);
    return found;
  }

  const LAYOUT = "pages[0].sections[0].layout";
  const HIDDEN = "pages[0].sections[1].hidden";
  const PARTS: readonly {
    readonly key: string;
    readonly change: () => Record<string, string | boolean>;
  }[] = [
    {
      key: "look",
      change: () => ({
        "theme.palette": other("theme.palette"),
        "theme.motion": other("theme.motion"),
      }),
    },
    {
      key: "action",
      change: () => ({ primary_action: other("primary_action") }),
    },
    {
      key: "sections:",
      change: () => ({
        [LAYOUT]: other(LAYOUT),
        [HIDDEN]: shown({ [HIDDEN]: true })[HIDDEN] !== true,
      }),
    },
  ];

  it.each(ANSWERS.flatMap((kind) => PARTS.map((one) => ({ kind, ...one }))))(
    "$key: shows what was chosen after a $kind answer, twice over",
    async ({ kind, key, change }) => {
      const answers: StructureState[] = [];
      const action = reader(key, () => kind, answers);
      mount(form(open(key), action));

      const first = change();
      fill(first);
      await press("save");
      expect(shown(first)).toEqual(first);

      const second = change();
      fill(second);
      await press("save");
      expect(shown(second)).toEqual(second);

      const last = answers.at(-1);
      if (last === undefined) throw new Error("no answer");
      const now = posted();
      expect(now).toEqual(postedAfresh(form(last, action)));
    },
  );

  it("keeps a palette the newly chosen theme isn't made for", async () => {
    const action = reader("look", () => "saved", []);
    mount(form(open("look"), action));
    const palette = other("theme.palette");
    fill({ "theme.palette": palette });
    await press("refresh");

    for (const theme of named("theme.id").map((one) => one.value)) {
      fill({ "theme.id": theme });
      await press("refresh");
      expect(shown({ "theme.palette": "" })).toEqual({
        "theme.palette": palette,
      });
    }
  });

  it("starts the add form again once its section is added", async () => {
    mount(
      form(
        open("sections:"),
        reader("sections:", () => "saved", []),
      ),
    );
    const picks = { new_section: other("new_section"), new_section_at: "1" };
    fill(picks);

    await press("add-section");

    expect(shown(picks)).toEqual({ new_section: "", new_section_at: "" });
  });

  it("moves a section's chosen layout with it", async () => {
    mount(
      form(
        open("sections:"),
        reader("sections:", () => "saved", []),
      ),
    );
    const chosen = other(LAYOUT);
    fill({ [LAYOUT]: chosen });

    await press("down:pages[0].sections[0]");

    expect(shown({ "pages[0].sections[1].layout": "" })).toEqual({
      "pages[0].sections[1].layout": chosen,
    });
  });
});

it("no form draws a plain dropdown of its own", () => {
  const src = join(import.meta.dirname, "..");
  const plain = readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx") && !file.endsWith(".test.tsx"))
    .filter((file) =>
      /<select\b/.test(
        readFileSync(join(src, file), "utf8").replaceAll(
          /\/\*[\s\S]*?\*\//g,
          "",
        ),
      ),
    )
    .map((file) => relative(src, join(src, file)));

  expect(plain).toEqual(["components/select.tsx"]);
});
