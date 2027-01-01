// @vitest-environment jsdom
/**
 * How an answer reaches a part's form (`lib/answer.ts`, #140): in the action's
 * reply, or in the page itself with JavaScript off, also when its script only
 * arrives after that. Never posted back from a script, and never swapped for
 * the page's own values. And which version the form carries.
 */
import { createRequire } from "node:module";

import type { ReactElement } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot, hydrateRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PartAction, PartAnswer, PartState } from "../lib/answer.ts";
import { drawingOf, postedOf } from "../lib/answer.ts";
import {
  PARTS,
  SITE_ID as ID,
  formOf,
  formStateOf,
  opening,
  pageOf,
} from "../lib/answer-testing.tsx";
import { pack, withoutScripts } from "../lib/pack.ts";
import { site } from "../lib/site-editor/testing.tsx";
import { VERSION } from "../lib/structure/testing.tsx";

import { OpenedField } from "./opened-field.tsx";
import { shownFor } from "./use-part-form.ts";

const OTHER = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const FULL = site("examples/full.json");

const { encodeReply } = createRequire(import.meta.url)(
  "next/dist/compiled/react-server-dom-webpack/client.node",
) as { encodeReply: (value: unknown) => Promise<string | FormData> };

const opened = (file: typeof FULL, key: string) => opening(file, key).state;
const DOWN = { kind: "api-unreachable" } as const;

function form(
  initial: PartState,
  action: PartAction = () => Promise.resolve(initial),
  text?: string,
): ReactElement {
  return formOf(initial, text, action);
}

/** Server code runs without a document, and the form asks which it is. */
async function onServer<Result>(run: () => Promise<Result>): Promise<Result> {
  const page = document;
  vi.stubGlobal("document", undefined);
  try {
    return await run();
  } finally {
    vi.stubGlobal("document", page);
  }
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

/** The page for an answer with JavaScript off, and its script arriving after. */
async function hydrate(
  initial: PartState,
  answer: PartAnswer,
  action?: PartAction,
): Promise<string[]> {
  act(() => {
    root.unmount();
  });
  const { raw } = await onServer(() => pageOf(initial, undefined, answer));
  container.innerHTML = raw;
  const errors: string[] = [];
  await act(async () => {
    root = hydrateRoot(container, form(initial, action), {
      formState: formStateOf(answer),
      onRecoverableError: (error) => errors.push(String(error)),
    });
    await Promise.resolve();
  });
  return errors;
}

const values = () =>
  [...container.querySelectorAll("input, textarea")]
    .map((one) => (one as HTMLInputElement).value)
    .join("\n");

/** A state with other words in it, as typed or as saved by someone else. */
const worded = (state: PartState, word: string) =>
  JSON.parse(JSON.stringify(state).replaceAll("Plumbing", word)) as PartState;

describe("what a form shows for an answer", () => {
  it.each(PARTS)(
    "is the answer's own drawing, or nothing, never the page's stored values: $key of $name",
    ({ file, key }) => {
      const initial = opened(file, key);
      const answer = { ...initial, label: "Typed", failure: DOWN };
      const short = withoutScripts(answer);
      const { drawing, ...lost } = short;
      if (drawing === undefined) throw new Error("no drawing");
      const [format, sum, shapes, shared] = drawing;

      expect(shownFor(answer, initial)).toBe(answer);
      expect(shownFor(short, initial)).toEqual({ ...answer, answered: true });
      for (const wrong of [
        undefined,
        null,
        "a drawing",
        drawingOf(initial),
        [format, sum, shapes, shared],
        [format, sum, shapes, shared, [0]],
        ["another format", ...pack(drawingOf(initial)).slice(1)],
      ])
        expect(
          shownFor({ ...lost, drawing: wrong } as never, initial),
        ).toBeUndefined();
      expect(shownFor(lost, initial)).toBeUndefined();
    },
  );

  it("is the page's new version after a save, or that it can't be shown", () => {
    const old = opened(FULL, "business");
    const page = { ...worded(old, "Newest"), base: OTHER };
    const short = withoutScripts({ ...old, saved: 7 });

    expect(shownFor(short, page)).toEqual({ ...page, saved: 7 });
    expect(shownFor(short, { kept: false })).toBeUndefined();
  });

  it("is what the page opened with when there is no answer", () => {
    const initial = opened(FULL, "business");
    const { part, base } = initial;
    expect(shownFor({ part, base }, initial)).toBe(initial);
  });
});

describe("a page drawn for an answer with JavaScript off", () => {
  it.each(["business", "sections:"])(
    "says the typing in %s couldn't be kept if the drawing isn't there, and shows no values",
    async (key) => {
      const initial = opened(FULL, key);
      const lost = { ...postedOf(initial), answered: true } as const;
      expect(await hydrate(initial, lost)).toEqual([]);

      expect(container.querySelector("form, input, textarea")).toBeNull();
      expect(container.querySelector("[role=alert]")?.textContent).toBe(
        "Nothing was saved, and what you typed couldn't be kept.Open this form again",
      );
    },
  );

  it("never says nothing was saved after a save that worked", async () => {
    const initial = opened(FULL, "business");
    const short = withoutScripts({ ...worded(initial, "Typed"), saved: 7 });
    expect(await hydrate(initial, short)).toEqual([]);

    expect(container.textContent).toContain("Saved as version 7");
    expect(container.textContent).not.toContain("Nothing was saved");
    expect(values()).toContain("Plumbing");
    expect(values()).not.toContain("Typed");
  });

  it("keeps the answer when its script arrives after, and posts none of its drawing from then on but what React holds in the page", async () => {
    const initial = opened(FULL, "business");
    const typed = { ...worded(initial, "Typed"), failure: DOWN };
    const states: unknown[] = [];
    const errors = await hydrate(
      initial,
      withoutScripts(typed),
      (previous, sent) => {
        states.push(previous, sent.has("with_scripts"));
        return Promise.resolve({ ...typed, status: "Second answer" });
      },
    );
    expect(errors).toEqual([]);
    expect(values()).toContain("Typed");
    expect(values()).not.toContain("Plumbing");
    expect(container.textContent).not.toContain("couldn't be kept");

    await press();
    expect(container.textContent).toContain("Second answer");
    expect(values()).toContain("Typed");
    expect(states).toEqual([
      { part: "business", base: VERSION, answered: true, failure: DOWN },
      true,
    ]);
  });
});

describe("a form being edited", () => {
  it("stays as it is when the page is drawn again with newer values", async () => {
    const state = opened(FULL, "business");
    const newer = worded(state, "Newer");

    await hydrate(state, withoutScripts(worded(state, "Typed")));
    expect(values()).toContain("Typed");
    mount(form(newer));
    expect(values()).toContain("Typed");
    expect(values()).not.toContain("Newer");

    act(() => {
      root.unmount();
    });
    root = createRoot(container);
    mount(form(state));
    // All of the markup: a box keeps its words when only its default changes.
    const before = container.innerHTML;
    mount(form({ ...newer, label: "Newer label", base: OTHER }));
    expect(container.innerHTML).toBe(before);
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
        failure: DOWN,
      };
      const posts: string[] = [];
      const states: unknown[] = [];
      mount(
        form(state, async (previous, sent) => {
          states.push(previous);
          // As the browser sends it, without the form's own fields.
          const body = await encodeReply([previous, new FormData()]);
          if (typeof body === "string") throw new Error("expected a form");
          posts.push(await new Response(body).text());
          expect(sent.get("part")).toBe(key);
          return answer;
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
    mount(<OpenedField siteId={ID} state={state} first={0} opened={own} />);
    expect(field()).toBe(own);
  });

  it.each(FOREIGN)("is never another %s's", (_, foreign) => {
    mount(<OpenedField siteId={ID} state={state} first={0} opened={foreign} />);
    expect(field()).toBeUndefined();
  });

  it.each(FOREIGN)(
    "isn't replaced by another %s's when the page is drawn again",
    (_, foreign) => {
      mount(<OpenedField siteId={ID} state={state} first={0} opened={own} />);
      mount(
        <OpenedField siteId={ID} state={state} first={0} opened={foreign} />,
      );
      expect(field()).toBe(own);
    },
  );

  it("is left out when the state the page was first drawn with leaves no room", () => {
    mount(
      <OpenedField siteId={ID} state={state} first={200_000} opened={own} />,
    );
    expect(field()).toBeUndefined();
  });

  it("is the newer one once the form is on that version", () => {
    const newer = text({ version: OTHER });
    mount(<OpenedField siteId={ID} state={state} first={0} opened={own} />);
    mount(
      <OpenedField
        siteId={ID}
        state={{ ...state, base: OTHER }}
        first={0}
        opened={newer}
      />,
    );
    expect(field()).toBe(newer);
  });
});
