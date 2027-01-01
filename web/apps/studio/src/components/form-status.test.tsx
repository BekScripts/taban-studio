// @vitest-environment jsdom
/**
 * What a form says about a save, for a screen reader: "Saving…" while it is
 * on its way, and the result once, with the focus.
 */
import { setTimeout as sleep } from "node:timers/promises";

import type { ReactElement } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ClientFormState } from "../lib/client-form.ts";
import { EMPTY_CLIENT_FORM } from "../lib/client-form.ts";
import type { IntakeFormState } from "../lib/intake-form.ts";
import { firstValues } from "../lib/intake-form.ts";
import { site } from "../lib/site-editor/testing.tsx";
import type { SiteFormState, VersionFormState } from "../lib/site-forms.ts";
import { EMPTY_SITE_FORM, EMPTY_VERSION_FORM } from "../lib/site-forms.ts";
import { sectionsState } from "../lib/structure/state.ts";
import {
  VERSION,
  structureHtml,
  structurePart,
} from "../lib/structure/testing.tsx";

import { ClientForm } from "./client-form.tsx";
import { IntakeForm } from "./intake-form.tsx";
import { SiteForm } from "./site-form.tsx";
import { SiteVersionForm } from "./site-version-form.tsx";

const ID = "0b6a2f1e-9c3d-4e5f-8a7b-6c5d4e3f2a1b";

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

/** An action whose answer waits until `answer` is called. */
function held<State>() {
  let answer: (state: State) => void = () => undefined;
  const action = (): Promise<State> =>
    new Promise((resolve) => {
      answer = resolve;
    });
  return {
    action,
    answer: (state: State) =>
      act(async () => {
        answer(state);
        await sleep(0);
      }),
  };
}

function press(words: string): Promise<void> {
  return act(async () => {
    const button = [...container.querySelectorAll("button")].find(
      ({ textContent }) => textContent === words,
    );
    if (button === undefined) throw new Error(`no button ${words}`);
    button.click();
    await sleep(0);
  });
}

/** Every live message there is now, as `role: words`. */
const messages = (): string[] =>
  [...container.querySelectorAll('[role="status"], [role="alert"]')]
    .map((line) => `${line.getAttribute("role") ?? ""}: ${line.textContent}`)
    .filter((line) => !line.endsWith(": "));

const focused = (): string => document.activeElement?.textContent ?? "";

const INTAKE: IntakeFormState = {
  values: firstValues({
    name: "Fernbrook Gutters",
    business_kind: "home_services",
  }),
  rows: { services: 1, links: 1 },
  errors: {},
  base: "",
};

describe("a form being saved", () => {
  const client = held<ClientFormState>();
  const place = held<SiteFormState>();
  const intake = held<IntakeFormState>();
  const file = held<VersionFormState>();
  // Every save is answered in the end: React holds back a later form's answer
  // while an earlier one's is still on its way.
  it.each([
    [
      "Add client",
      "Adding…",
      <ClientForm key="client" action={client.action} />,
      () => client.answer(EMPTY_CLIENT_FORM),
    ],
    [
      "Add site",
      "Adding…",
      <SiteForm
        key="site"
        clientId={ID}
        action={place.action}
        className={undefined}
      />,
      () => place.answer(EMPTY_SITE_FORM),
    ],
    [
      "Save",
      "Saving…",
      <IntakeForm
        key="intake"
        action={intake.action}
        initial={INTAKE}
        clientId={ID}
        version={null}
      />,
      () => intake.answer(INTAKE),
    ],
    [
      "Save as a new version",
      "Saving…",
      <SiteVersionForm
        key="file"
        siteId={ID}
        base={null}
        action={file.action}
        className={undefined}
      />,
      () => file.answer(EMPTY_VERSION_FORM),
    ],
  ] satisfies [string, string, ReactElement, () => Promise<void>][])(
    'says so once: "%s"',
    async (button, working, form, answer) => {
      mount(form);
      expect(messages()).toEqual([]);
      // There before it has words: a line that arrives with them can be missed.
      expect(container.querySelectorAll('[role="status"]')).toHaveLength(1);

      await press(button);

      expect(messages()).toEqual([`status: ${working}`]);
      const said = [...container.querySelectorAll("button")].filter(
        ({ textContent }) => textContent === working,
      );
      expect(said).toHaveLength(1);

      await answer();

      expect(messages()).toEqual([]);
    },
  );
});

describe("the intake form, saved", () => {
  const saved = (number: number): IntakeFormState => ({
    ...INTAKE,
    base: ID,
    saved: { number, missing: 1 },
  });

  it("gives the saved line the focus, in the save bar, and says it once", async () => {
    const { action, answer } = held<IntakeFormState>();
    mount(
      <IntakeForm
        action={action}
        initial={INTAKE}
        clientId={ID}
        version={null}
      />,
    );
    expect(container.textContent).toContain("Nothing is saved yet.");

    await press("Save");
    await answer(saved(1));

    expect(focused()).toMatch(/^Saved as version 1\. /);
    expect(messages()).toEqual([`status: ${focused()}`]);
    const bar = document.activeElement?.parentElement;
    expect(bar?.querySelector('button[value="save"]')).not.toBeNull();
    expect(container.textContent).not.toContain("Nothing is saved yet.");
    expect(container.textContent).toContain("You're changing version 1.");
  });

  it("knows its version through a refusal, which takes the focus instead", async () => {
    const { action, answer } = held<IntakeFormState>();
    mount(
      <IntakeForm
        action={action}
        initial={INTAKE}
        clientId={ID}
        version={null}
      />,
    );
    await press("Save");
    await answer(saved(1));
    await press("Save");
    await answer({ ...INTAKE, base: ID, errors: { notes: "Check this." } });

    expect(document.activeElement?.getAttribute("role")).toBe("alert");
    expect(messages()).toHaveLength(1);
    expect(container.textContent).toContain("You're changing version 1.");
  });

  it("names its two buttons for more rows apart", () => {
    mount(
      <IntakeForm
        action={held<IntakeFormState>().action}
        initial={INTAKE}
        clientId={ID}
        version={null}
      />,
    );

    const more = [
      ...container.querySelectorAll('button[name="intent"][value="more"]'),
    ].map(({ textContent }) => textContent);

    expect(more).toEqual([
      "Save and add more services",
      "Save and add more links",
    ]);
  });
});

describe("the site file form", () => {
  it.each([
    [
      "saved, as a status",
      { errors: {}, note: "", saved: 5 },
      "status",
      /^Saved as version 5\. The preview shows it\.$/,
    ],
    [
      "a conflict, under the same name as in the editor",
      { errors: {}, note: "", conflict: true },
      "alert",
      /^Someone else saved this siteNot saved: a newer version was saved/,
    ],
    [
      "a refusal, with a link to the field",
      { errors: { site_file: "Choose a site file to save." }, note: "" },
      "alert",
      /^Choose a site file to save\.$/,
    ],
  ] satisfies [string, VersionFormState, string, RegExp][])(
    "says %s, once and with the focus",
    async (_name, state, role, words) => {
      const { action, answer } = held<VersionFormState>();
      mount(
        <SiteVersionForm
          siteId={ID}
          base={VERSION}
          action={action}
          className={undefined}
        />,
      );

      await press("Save as a new version");
      await answer(state);

      expect(document.activeElement?.getAttribute("role")).toBe(role);
      expect(focused()).toMatch(words);
      expect(messages()).toHaveLength(1);
    },
  );
});

describe("the question before a section is removed", () => {
  it("is asked once", () => {
    const full = site("examples/full.json");
    const sections = structurePart(full, "sections:contact");
    if (sections.kind !== "sections") throw new Error("not a section list");
    container.innerHTML = structureHtml(full, "sections:contact", {
      ...sectionsState(full, sections, VERSION, undefined, new Map(), [], {
        confirm: 2,
      }),
      status: 'Remove the map section? Press "Yes, remove it" to confirm.',
    });

    const asked = messages().filter((line) => line.includes("Remove the"));

    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatch(/^alert: /);
  });
});
