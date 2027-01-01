// @vitest-environment jsdom
/**
 * How an answer reaches a part's form (`lib/answer.ts`, #140): drawn the same
 * in the action's reply and through the page, never posted back, never
 * swapped for the page's own values. And which version the form carries.
 */
import { createRequire } from "node:module";

import type { ReactElement } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Handed, PartAction, PartState, Posted } from "../lib/answer.ts";
import { drawingOf, postedOf, shownFor } from "../lib/answer.ts";
import { openState, partFor, partsFor } from "../lib/site-editor/state.ts";
import { SITES, site } from "../lib/site-editor/testing.tsx";
import {
  openStructure,
  structurePartFor,
  structureParts,
} from "../lib/structure/state.ts";
import { VERSION } from "../lib/structure/testing.tsx";

import { OpenedField } from "./opened-field.tsx";
import { SiteEditorForm } from "./site-editor/site-editor-form.tsx";
import { StructureForm } from "./structure/structure-form.tsx";

const ID = "0b6a2f1e-9c3d-4e5f-8a7b-6c5d4e3f2a1b";
const OTHER = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const FULL = site("examples/full.json");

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

function opened(file: (typeof PARTS)[number]["file"], key: string): PartState {
  const content = partFor(file, key);
  if (content !== undefined) return openState(file, content, VERSION);
  const structure = structurePartFor(file, key);
  if (structure === undefined) throw new Error(`no part ${key}`);
  return openStructure(file, structure, VERSION);
}

function form(
  initial: PartState | Posted,
  more: {
    readonly handed?: Handed | undefined;
    readonly action?: PartAction;
    readonly opened?: string;
  } = {},
): ReactElement {
  const props = {
    action: () => Promise.resolve(initial),
    siteId: ID,
    newestHref: "/",
    postTo: "/sites/x",
    ...more,
  };
  // A page drawn for an answer starts from the answer itself, as React does.
  const state = initial as never;
  return /^(look|action|sections:)/.test(initial.part) ? (
    <StructureForm {...props} initial={state} actionHref="/" />
  ) : (
    <SiteEditorForm {...props} initial={state} />
  );
}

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

function mount(element: ReactElement): void {
  act(() => {
    root.render(element);
  });
}

async function press(): Promise<void> {
  const button =
    container.querySelector<HTMLButtonElement>("button[value=save]");
  await act(async () => {
    button?.click();
    await Promise.resolve();
  });
}

/** An answer as the page gets it with JavaScript off. */
function throughPage(state: PartState): {
  readonly short: Posted;
  readonly handed: Handed;
} {
  return {
    short: { ...postedOf(state), answered: true },
    handed: { base: state.base, drawing: drawingOf(state) },
  };
}

describe("an answer", () => {
  it.each(PARTS)(
    "of every kind draws $key of $name the same in the reply and through the page",
    ({ file, key }) => {
      const state = opened(file, key);
      const wrong = [{ id: "f-x", label: "A field", message: "Is wrong" }];
      for (const answer of [
        state,
        { ...state, saved: 4 },
        { ...state, status: "Moved it up." },
        { ...state, errors: wrong, elsewhere: ["Something else is wrong"] },
        { ...state, failure: { kind: "api-unreachable" } as const },
        {
          ...state,
          conflict: { id: OTHER, number: 3, savedAt: "2026-01-02T03:04:05Z" },
        },
      ]) {
        const { short, handed } = throughPage(answer);
        const whole = renderToStaticMarkup(form(answer));

        expect(renderToStaticMarkup(form(short, { handed }))).toBe(whole);
        expect(shownFor(answer, { initial: state, handed: undefined })).toBe(
          answer,
        );
      }
    },
  );

  it.each(["business", "sections:"])(
    "without its drawing, or with another version's, says the typing in %s couldn't be kept and shows no values",
    (key) => {
      const state = opened(FULL, key);
      const { short, handed } = throughPage(state);
      for (const given of [undefined, { ...handed, base: OTHER }]) {
        mount(form(short, { handed: given }));
        expect(container.querySelector("form, input, textarea")).toBeNull();
        expect(container.querySelector("[role=alert]")?.textContent).toBe(
          "Nothing was saved, and what you typed couldn't be kept.Open this form again",
        );
        act(() => {
          root.unmount();
        });
        root = createRoot(container);
      }
    },
  );

  it.each(PARTS)(
    "without its own drawing never becomes the page's stored values: $key of $name",
    ({ file, key }) => {
      const initial = opened(file, key);
      const { short, handed } = throughPage(initial);

      expect(shownFor(short, { initial, handed: undefined })).toBeUndefined();
      expect(
        shownFor(short, { initial, handed: { ...handed, base: OTHER } }),
      ).toBeUndefined();
      expect(shownFor(postedOf(initial), { initial, handed })).toBe(initial);
    },
  );

  it("to a save that worked never says nothing was saved", () => {
    const { short } = throughPage({ ...opened(FULL, "business"), saved: 7 });
    mount(form(short));

    expect(container.querySelector("form")).toBeNull();
    expect(container.textContent).toContain("Saved as version 7");
    expect(container.textContent).not.toContain("Nothing was saved");
  });

  it("stays as it is when the page is drawn again with newer values", () => {
    const state = opened(FULL, "business");
    const typed = JSON.parse(
      JSON.stringify(state).replaceAll("Plumbing", "Typed"),
    ) as PartState;
    const newer = opened(
      JSON.parse(
        JSON.stringify(FULL).replaceAll("Plumbing", "Newer"),
      ) as typeof FULL,
      "business",
    );
    const values = () =>
      [...container.querySelectorAll("input, textarea")]
        .map((one) => (one as HTMLInputElement).value)
        .join("\n");

    const { short, handed } = throughPage(typed);
    mount(form(short, { handed }));
    expect(values()).toContain("Typed");
    mount(form(newer));
    expect(values()).toContain("Typed");
    expect(values()).not.toContain("Newer");

    act(() => {
      root.unmount();
    });
    root = createRoot(container);
    mount(form(state));
    const before = values();
    mount(form(newer));
    expect(values()).toBe(before);
    expect(before).toContain("Plumbing");
  });
});

describe("a post with JavaScript on", () => {
  it.each(["business", "page:", "media", "look", "action", "sections:"])(
    "of %s holds none of the drawing, the first time or after an answer",
    async (key) => {
      const state = opened(FULL, key);
      const answer = {
        ...state,
        failure: { kind: "api-unreachable" } as const,
      };
      const posts: string[] = [];
      const states: unknown[] = [];
      mount(
        form(state, {
          action: async (previous, sent) => {
            states.push(previous);
            // As the browser sends it, without the form's own fields.
            const body = await encodeReply([previous, new FormData()]);
            if (typeof body === "string") throw new Error("expected a form");
            posts.push(await new Response(body).text());
            expect(sent.get("part")).toBe(key);
            return answer;
          },
        }),
      );
      await press();
      await press();
      await press();

      const own = { part: key, base: VERSION };
      const after = { ...own, failure: { kind: "api-unreachable" } };
      expect(states).toEqual([own, after, after]);
      for (const text of posts) {
        for (const name of Object.keys(drawingOf(answer)))
          expect(text).not.toContain(`"${name}"`);
        expect(text).not.toContain(state.label);
        expect(text.length).toBeLessThan(1_000);
      }
    },
  );
});

describe("the version a form carries", () => {
  const state = opened(FULL, "business");
  /** Written out here, so it can't follow a mistake in `openedFor`. */
  const text = (whose: object, file = "{}") =>
    `${JSON.stringify({ site: ID, version: VERSION, part: "business", ...whose }).slice(0, -1)},"file":${file}}`;
  const own = text({});
  const field = () =>
    container.querySelector<HTMLInputElement>('input[name="opened_version"]')
      ?.value;
  const FOREIGN = [
    ["site", text({ site: OTHER })],
    ["version", text({ version: OTHER })],
    ["part", text({ part: "media" })],
  ] as const;

  it("is its own", () => {
    mount(<OpenedField siteId={ID} state={state} opened={own} />);
    expect(field()).toBe(own);
  });

  it.each(FOREIGN)("is never another %s's", (_, foreign) => {
    mount(<OpenedField siteId={ID} state={state} opened={foreign} />);
    expect(field()).toBeUndefined();
  });

  it.each(FOREIGN)(
    "isn't replaced by another %s's when the page is drawn again",
    (_, foreign) => {
      mount(<OpenedField siteId={ID} state={state} opened={own} />);
      mount(<OpenedField siteId={ID} state={state} opened={foreign} />);
      expect(field()).toBe(own);
    },
  );

  it("is the newer one once the form is on that version", () => {
    const newer = text({ version: OTHER });
    mount(<OpenedField siteId={ID} state={state} opened={own} />);
    mount(
      <OpenedField
        siteId={ID}
        state={{ ...state, base: OTHER }}
        opened={newer}
      />,
    );
    expect(field()).toBe(newer);
  });
});
