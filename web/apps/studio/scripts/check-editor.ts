/**
 * The content editor in a real browser, for `make check-studio-browser`
 * (`check-browser.ts` calls `checkEditor`). On a phone-sized window, with a
 * fixture site saved through the API, it checks that:
 *
 * - with JavaScript on, an edit is saved, and the page shows the new version
 *   without a reload;
 * - a refused save announces its errors, moves focus to them, links each to
 *   its field, and keeps what was typed;
 * - with JavaScript off, an edit is saved; a save made stale by someone
 *   else's is refused and keeps what was typed, and is saved as the newest
 *   version only when asked;
 * - an FAQ item is added with JavaScript on and off, and saved;
 * - a part saved unchanged through the browser gives the same site file;
 * - every control in the form is at least 44px tall, and a field can be
 *   reached and changed by keyboard alone;
 * - axe finds nothing wrong on each kind of part, colour contrast included.
 *
 * Then `checkWorkspace` checks the page those forms sit in, at 1280, 1024 and
 * 375px: the whole Tab order, the skip link, where the regions are on each
 * side of the two breakpoints, editing and a conflict by keyboard alone, where
 * the focus goes after a save, axe, target sizes, sideways scroll and reduced
 * motion.
 */
import { isDeepStrictEqual } from "node:util";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import type { Tab } from "@taban/headless-chrome";

import { ROOT } from "./test-stack.ts";
import type { Stack } from "./test-stack.ts";

type Report = (ok: boolean, line: string) => void;

/** The tab `check-browser.ts` drives, with what this check needs of it. */
type EditorTab = Tab & {
  width(width: number): Promise<void>;
  nextLoad(): Promise<void>;
  text(expression: string): Promise<string>;
  press(key: "Tab" | "Enter"): Promise<void>;
  type(text: string): Promise<void>;
  tabTo(selector: string, limit?: number): Promise<boolean>;
};

async function api(
  stack: Stack,
  token: string,
  path: string,
  body?: unknown,
): Promise<Record<string, unknown>> {
  const response = await fetch(`${stack.base_url}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok)
    throw new Error(`${path} answered ${String(response.status)}`);
  return (await response.json()) as Record<string, unknown>;
}

async function fixture(slug: string): Promise<Record<string, unknown>> {
  return JSON.parse(
    await readFile(join(ROOT, "fixtures/sites", slug, "site.json"), "utf8"),
  ) as Record<string, unknown>;
}

/** The current version of a site, from the API. */
async function current(
  stack: Stack,
  token: string,
  siteId: string,
): Promise<{ readonly id: string; readonly site_file: unknown }> {
  const site = await api(stack, token, `/v1/sites/${siteId}`);
  return site.current_version as { id: string; site_file: unknown };
}

/** Waits until `expression` is true in the tab, for up to 15 seconds. */
async function until(tab: Tab, expression: string): Promise<boolean> {
  for (let tries = 0; tries < 150; tries++) {
    if ((await tab.evaluate(expression)) === true) return true;
    await sleep(100);
  }
  return false;
}

/** Sets the editor's fields by name. */
async function fill(
  tab: Tab,
  fields: Readonly<Record<string, string>>,
): Promise<void> {
  await tab.evaluate(`(() => {
    const fields = ${JSON.stringify(fields)};
    const form = document.querySelector("#inspector form");
    for (const [name, value] of Object.entries(fields)) {
      for (const control of form.querySelectorAll('[name="' + name + '"]')) {
        control.value = value;
      }
    }
  })()`);
}

/** Presses the editor's visible button for an intent. */
async function press(tab: Tab, intent: string): Promise<void> {
  await tab.evaluate(
    `[...document.querySelectorAll('main form button[value=${JSON.stringify(intent)}]')].at(-1).click()`,
  );
}

/** A field's value, by name. */
function valueOf(tab: EditorTab, name: string): Promise<string> {
  return tab.text(
    `document.querySelector('main form [name=${JSON.stringify(name)}]')?.value ?? ""`,
  );
}

/** Whether the page's text holds `text`. */
async function says(tab: EditorTab, text: string): Promise<boolean> {
  return (await tab.text("document.body.innerText")).includes(text);
}

export async function checkEditor(options: {
  readonly tab: EditorTab;
  readonly stack: Stack;
  readonly origin: string;
  readonly token: string;
  readonly report: Report;
  readonly axe: () => Promise<string[]>;
}): Promise<{ readonly editPaths: readonly string[] }> {
  const { tab, stack, origin, token, report, axe } = options;

  const client = await api(stack, token, "/v1/clients", {
    name: "Editor Check Fixtures",
    business_kind: "home_services",
    status: "active",
  });
  const sites: string[] = [];
  for (const slug of ["clovermint-lawn-co", "copperlark-plumbing"]) {
    const site = await api(
      stack,
      token,
      `/v1/clients/${String(client.id)}/sites`,
      {
        name: slug,
      },
    );
    await api(stack, token, `/v1/sites/${String(site.id)}/versions`, {
      base_version_id: null,
      site_file: await fixture(slug),
    });
    sites.push(String(site.id));
  }
  const [siteId = "", unchangedId = ""] = sites;
  const edit = (part: string, page = "") =>
    `${origin}/sites/${siteId}?${new URLSearchParams({ part, page, width: "375" }).toString()}`;
  const heading = "pages[0].sections[0].heading";
  const faq = "pages[1].sections[2].items";

  await tab.width(375);

  // --- JavaScript on: an edit saved, and the page at the new version --------
  await tab.navigate(edit("page:"));
  await fill(tab, { [heading]: "Lawns cut on the day we say" });
  await press(tab, "save");
  const saved = await until(
    tab,
    `document.querySelector('#inspector form [role="status"]')?.textContent.includes("Saved as version 2.") ?? false`,
  );
  const shown = await until(
    tab,
    `document.body.innerText.includes("Version 2, saved")`,
  );
  report(
    saved &&
      shown &&
      (await valueOf(tab, heading)) === "Lawns cut on the day we say",
    "with JavaScript on, an edit on a phone is saved, and the page shows the new version",
  );

  // --- a refused save -------------------------------------------------------
  await tab.navigate(edit("business"));
  await fill(tab, {
    "business.tagline": "",
    "business.trade": "lawn people",
  });
  await press(tab, "save");
  const announced = await until(
    tab,
    `document.activeElement?.getAttribute("role") === "alert"`,
  );
  const linked = await tab.evaluate(
    `[...document.querySelectorAll('[role="alert"] a')].every((a) => document.getElementById(a.getAttribute("href").slice(1)) !== null)`,
  );
  report(
    announced &&
      linked === true &&
      (await valueOf(tab, "business.trade")) === "lawn people",
    "a refused edit moves focus to its errors, links each to its field, and keeps what was typed",
  );
  const refusedAxe = await axe();
  report(
    refusedAxe.length === 0,
    `axe on a refused edit: ${refusedAxe.length === 0 ? "nothing wrong" : refusedAxe.join("; ")}`,
  );

  // --- keyboard alone ------------------------------------------------------
  // The parts and the preview come before the form: past them by the skip link.
  await tab.navigate(edit("business"));
  const skipped = await tab.tabTo('a[href="#inspector"]');
  await tab.press("Enter");
  const reached = skipped && (await tab.tabTo('[name="business.trade"]'));
  await tab.evaluate(`document.activeElement.select()`);
  await tab.type("lawn and hedge care");
  const typed = await valueOf(tab, "business.trade");
  report(
    reached && typed === "lawn and hedge care",
    `a field is reached and changed by keyboard alone (${typed})`,
  );

  // --- every control at least 44px tall --------------------------------------
  const small = await tab.evaluate(`[...document.querySelectorAll(
      "main form button:not([aria-hidden]), main form input:not([type=hidden]):not([type=checkbox]), main form select, main form textarea, main form summary, main form label:has(input[type=checkbox])"
    )].filter((element) => {
      const box = element.getBoundingClientRect();
      return box.height > 0 && box.height < 44;
    }).map((element) => element.outerHTML.slice(0, 80))`);
  report(
    Array.isArray(small) && small.length === 0,
    `every control in the editor is at least 44px tall${Array.isArray(small) && small.length > 0 ? `: ${small.join(", ")}` : ""}`,
  );

  // --- JavaScript off: an edit, then a stale save ----------------------------
  await tab.send("Emulation.setScriptExecutionDisabled", { value: true });
  await tab.navigate(edit("business"));
  await fill(tab, { "business.trade": "lawn care" });
  let loaded = tab.nextLoad();
  await press(tab, "save");
  await loaded;
  const plainSaved = await says(tab, "Saved as version 3.");

  await tab.navigate(edit("business"));
  const newest = await current(stack, token, siteId);
  await api(stack, token, `/v1/sites/${siteId}/versions`, {
    base_version_id: newest.id,
    site_file: newest.site_file,
    note: "Saved on another device.",
  });
  await fill(tab, { "business.trade": "lawn and garden care" });
  loaded = tab.nextLoad();
  await press(tab, "save");
  await loaded;
  const banner = await says(tab, "Someone else saved this site");
  const kept = await valueOf(tab, "business.trade");
  loaded = tab.nextLoad();
  await press(tab, "overwrite");
  await loaded;
  const mine = await says(tab, "Saved as version 5.");
  report(plainSaved, "with JavaScript off, an edit is saved");
  report(
    banner && kept === "lawn and garden care",
    `with JavaScript off, a stale save is refused and keeps what was typed (${kept})`,
  );
  report(
    mine,
    "with JavaScript off, the refused edit is saved as the newest version when asked",
  );

  // --- an FAQ item added, with JavaScript off, then on ----------------------
  const items = async (): Promise<number> =>
    Number(
      await tab.text(
        `document.querySelector('[name=${JSON.stringify(`${faq}~count`)}]')?.value ?? "0"`,
      ),
    );
  await tab.navigate(edit("page:quote", "quote"));
  const before = await items();
  loaded = tab.nextLoad();
  await press(tab, `add:${faq}`);
  await loaded;
  const at = `${faq}[${String(before)}]`;
  await fill(tab, {
    [`${at}.question`]: "Do you mow in the rain?",
    [`${at}.answer`]:
      "Not in heavy rain: we move the visit to the next dry day.",
  });
  loaded = tab.nextLoad();
  await press(tab, "save");
  await loaded;
  const addedOff =
    (await says(tab, "Saved as version 6.")) && (await items()) === before + 1;
  await tab.send("Emulation.setScriptExecutionDisabled", { value: false });

  await tab.navigate(edit("page:quote", "quote"));
  await press(tab, `add:${faq}`);
  const second = `${faq}[${String(before + 1)}]`;
  const appeared = await until(
    tab,
    `document.querySelector('[name=${JSON.stringify(`${second}.question`)}]') !== null && document.activeElement?.getAttribute("role") === "status"`,
  );
  await fill(tab, {
    [`${second}.question`]: "Do you clear the clippings?",
    [`${second}.answer`]: "Yes, every visit.",
  });
  await press(tab, "save");
  const addedOn = await until(
    tab,
    `document.querySelector('#inspector form [role="status"]')?.textContent.includes("Saved as version 7.") ?? false`,
  );
  report(addedOff, "with JavaScript off, an FAQ item is added and saved");
  report(
    appeared && addedOn,
    "with JavaScript on, an FAQ item is added, its status takes focus, and it is saved",
  );

  // --- a part saved unchanged, through the browser ---------------------------
  const untouched = await current(stack, token, unchangedId);
  await tab.navigate(
    `${origin}/sites/${unchangedId}?${new URLSearchParams({ part: "page:", page: "", width: "375" }).toString()}`,
  );
  await press(tab, "save");
  const savedUnchanged = await until(
    tab,
    `document.querySelector('#inspector form [role="status"]')?.textContent.includes("Saved as version 2.") ?? false`,
  );
  const after = await current(stack, token, unchangedId);
  report(
    savedUnchanged && isDeepStrictEqual(after.site_file, untouched.site_file),
    "with JavaScript on, a page saved unchanged gives the same site file",
  );

  // --- axe on each kind of part ---------------------------------------------
  const editPaths = ["business", "page:", "media"].map(
    (part) => `/sites/${siteId}?${new URLSearchParams({ part }).toString()}`,
  );
  for (const path of editPaths) {
    await tab.navigate(`${origin}${path}`);
    const found = await axe();
    report(
      found.length === 0,
      `axe on ${path}: ${found.length === 0 ? "nothing wrong" : found.join("; ")}`,
    );
  }
  await checkWorkspace(options, siteId, String(client.id));
  return { editPaths };
}

/** The Save button Enter doesn't press: the visible one, in the save bar. */
const SAVE = '#inspector form button[value="save"]:not([tabindex])';

/**
 * What Tab has reached: its name, or "" when it is nothing, and whether it is
 * the element the last press reached (a time's parts, or the frame's links).
 */
const FOCUSED = `(() => {
  const at = document.activeElement;
  const again = at === window.lastStop;
  window.lastStop = at;
  const name =
    at === null || at === document.body ? ""
    : at.tagName === "IFRAME" ? "the frame"
    : at.getAttribute("role") === "group" ? "the preview's box"
    : at.getAttribute("aria-label") ?? at.labels?.[0]?.textContent ?? at.textContent;
  return { name: name.trim().replace(/\\s+/g, " "), again };
})()`;

/** The names of what Tab can reach in the open form, in the page's order. */
const FORM_STOPS = `[...document.querySelectorAll("#inspector form :is(a[href], button, input, select, summary, textarea)")]
  .filter((element) => element.type !== "hidden" && element.tabIndex >= 0 && element.checkVisibility())
  .map((element) => (element.getAttribute("aria-label") ?? element.labels?.[0]?.textContent ?? element.textContent).trim().replace(/\\s+/g, " "))`;

/**
 * Whether the save bar hides any of the focused element, or a text area's
 * first two lines: the browser brings the line being typed into view, not the
 * whole of a text area, which can be taller than the screen.
 */
const UNDER_BAR = `(() => {
  const at = document.activeElement;
  const bar = document.querySelector(${JSON.stringify(SAVE)})?.parentElement;
  if (!bar || !at.closest("#inspector form") || bar.contains(at)) return "";
  const { top, bottom } = at.getBoundingClientRect();
  const edge = bar.getBoundingClientRect().top;
  const needed = at.tagName === "TEXTAREA" ? Math.min(bottom, top + 60) : bottom;
  return needed > edge ? at.name + " " + Math.round(top) + " to " + Math.round(bottom) + ", under " + Math.round(edge) : "";
})()`;

/** Which element shows, and where: for the regions at each width. */
const REGIONS = `(() => {
  const box = (selector) => {
    const element = document.querySelector(selector);
    if (!element?.checkVisibility()) return null;
    const { left, top, right, bottom, width } = element.getBoundingClientRect();
    return { left, top, right, bottom, width };
  };
  const nav = 'nav[aria-labelledby="parts-title"]';
  return {
    column: box(nav + " > div"),
    picker: box(nav + " > details"),
    parts: box("div:has(> " + nav + ")"),
    stage: box("main section:has(> div > iframe)"),
    inspector: box("#inspector"),
    window: document.documentElement.clientWidth,
  };
})()`;

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
}

/** The site page's three regions, whichever part is open in them. */
async function checkWorkspace(
  options: {
    readonly tab: EditorTab;
    readonly stack: Stack;
    readonly origin: string;
    readonly token: string;
    readonly report: Report;
    readonly axe: () => Promise<string[]>;
  },
  siteId: string,
  clientId: string,
): Promise<void> {
  const { tab, stack, origin, token, report, axe } = options;
  const at = (part?: string, id = siteId) =>
    `${origin}/sites/${id}${part === undefined ? "" : `?${new URLSearchParams({ part }).toString()}`}`;
  const scripts = (on: boolean) =>
    tab.send("Emulation.setScriptExecutionDisabled", { value: !on });
  const list = async (expression: string): Promise<string[]> => {
    const found = await tab.evaluate(expression);
    return Array.isArray(found) ? found.map(String) : ["(no answer)"];
  };
  /** Someone else, on another device, saves the site as it is. */
  const elsewhere = async (): Promise<void> => {
    const { id, site_file } = await current(stack, token, siteId);
    await api(stack, token, `/v1/sites/${siteId}/versions`, {
      base_version_id: id,
      site_file,
    });
  };
  const trade = async (): Promise<string> =>
    (
      (await current(stack, token, siteId)).site_file as {
        business: { trade: string };
      }
    ).business.trade;

  // --- the whole Tab order ----------------------------------------------------
  const wide = [
    "Business",
    "Home",
    "Quote and hours",
    "Photos and videos",
    "Look",
    "Main button",
    "Sections on Home",
    "Sections on Quote and hours",
  ];
  for (const [width, account, parts] of [
    [1280, "Sign out", wide],
    [1024, "Sign out", ["Part: Business"]],
    [375, "Account", ["Part: Business"]],
  ] as const) {
    await tab.width(width);
    await tab.navigate(at("business"));
    const form = await list(FORM_STOPS);
    const expected = [
      "Skip to content",
      "Clients",
      account,
      "Clients",
      "Editor Check Fixtures",
      "Check for a newer version",
      ...parts,
      "Save a version from a site file",
      "Skip to the form",
      "Home",
      "Quote and hours",
      "Phone (375)",
      "Tablet (768)",
      "Desktop (1280)",
      "the preview's box",
      "the frame",
      ...form,
    ];
    const stops: string[] = [];
    const covered: string[] = [];
    for (let presses = 0; presses < 300; presses++) {
      await tab.press("Tab");
      // The frame may run in a process of its own: the focus gets there a
      // moment after the key.
      await until(tab, "document.activeElement !== document.body");
      const { name: stop, again } = (await tab.evaluate(FOCUSED)) as {
        name: string;
        again: boolean;
      };
      if (!again) stops.push(stop);
      const under = await tab.text(UNDER_BAR);
      if (under !== "") covered.push(under);
      if (stops.length >= expected.length || stop === "") break;
    }
    const wrong = expected.findIndex((name, index) => stops[index] !== name);
    report(
      form.length > 5 &&
        form.at(-1) === "Save Business" &&
        isDeepStrictEqual(stops, expected),
      `Tab goes through the header, the parts, the preview and the form in order at ${String(width)}px (${String(stops.length)} stops)${wrong < 0 ? "" : `: stop ${String(wrong + 1)} is "${stops[wrong] ?? "missing"}", not "${expected[wrong] ?? ""}"`}`,
    );
    report(
      covered.length === 0,
      `the save bar covers nothing Tab reaches at ${String(width)}px${covered.length === 0 ? "" : `: ${covered.join(", ")}`}`,
    );
  }

  // --- the skip link ------------------------------------------------------------
  for (const [width, on] of [
    [1280, true],
    [375, false],
  ] as const) {
    await tab.width(width);
    await scripts(on);
    await tab.navigate(at("business"));
    const skip = 'a[href="#inspector"]';
    const hidden = await tab.evaluate(
      `document.querySelector(${JSON.stringify(skip)}).getBoundingClientRect().width <= 1`,
    );
    const reached = await tab.tabTo(skip, 30);
    const shown = await tab.evaluate(`(() => {
      const box = document.activeElement.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return box.height >= 32 && hit === document.activeElement;
    })()`);
    await tab.press("Enter");
    const moved = await tab.evaluate(
      `document.activeElement.id === "inspector"`,
    );
    await tab.press("Tab");
    const next = await tab.evaluate(
      `document.activeElement === document.querySelector('[name="business.name"]')`,
    );
    report(
      hidden === true &&
        reached &&
        shown === true &&
        moved === true &&
        next === true,
      `"Skip to the form" shows on focus and leads to the first field at ${String(width)}px, JavaScript ${on ? "on" : "off"}`,
    );
  }
  await scripts(true);

  // --- the regions on each side of both breakpoints -----------------------------
  const places: string[] = [];
  for (const width of [767, 768, 1199, 1200]) {
    await tab.width(width);
    await tab.navigate(at("business"));
    const { column, picker, parts, stage, inspector, window } =
      (await tab.evaluate(REGIONS)) as Record<
        "column" | "picker" | "parts" | "stage" | "inspector",
        Box | null
      > & { window: number };
    if (parts === null || stage === null || inspector === null) {
      places.push(`${String(width)}: a region is missing`);
      continue;
    }
    const beside = stage.right === inspector.left && inspector.right === window;
    const fine =
      width < 768
        ? column === null &&
          picker !== null &&
          parts.bottom === stage.top &&
          stage.bottom === inspector.top &&
          [parts, stage, inspector].every((box) => box.width === window)
        : width < 1200
          ? column === null &&
            picker !== null &&
            parts.width === window &&
            parts.bottom === stage.top &&
            stage.top === inspector.top &&
            beside &&
            inspector.width === (width === 768 ? 360 : 400)
          : column !== null &&
            picker === null &&
            parts.left === 0 &&
            parts.width === 248 &&
            parts.right === stage.left &&
            parts.top === stage.top &&
            beside &&
            inspector.width === 400;
    if (!fine)
      places.push(
        `${String(width)}: ${JSON.stringify({ column, picker, parts, stage, inspector })}`,
      );
  }
  report(
    places.length === 0,
    `one column below 768px, the preview beside the form from 768px, and three columns from 1200px${places.length === 0 ? "" : `: ${places.join("; ")}`}`,
  );

  // --- by keyboard alone: pick a part, edit, save, and save over a conflict -----
  for (const [width, on] of [
    [1024, true],
    [375, false],
  ] as const) {
    await tab.width(width);
    await scripts(on);
    await tab.navigate(at());
    const told: string[] = [];
    const must = (ok: unknown, step: string): void => {
      if (ok !== true) told.push(step);
    };
    /** Presses Enter on what has the focus and waits for `expression`. */
    const enter = async (expression: string): Promise<boolean> => {
      const loaded = on ? undefined : tab.nextLoad();
      await tab.press("Enter");
      await loaded;
      return until(tab, expression);
    };
    const status = `document.activeElement.getAttribute("role") === "status" && document.activeElement.textContent.startsWith("Saved as version ")`;
    const inView = `(() => { const box = document.activeElement.getBoundingClientRect(); return scrollY >= 0 && box.top >= 0 && box.bottom <= innerHeight; })()`;

    must(
      await tab.tabTo('nav[aria-labelledby="parts-title"] summary'),
      "reach the picker",
    );
    await tab.press("Enter");
    must(
      await tab.tabTo(
        'nav[aria-labelledby="parts-title"] details[open] a[href*="part=business"]',
      ),
      "reach Business in the open picker",
    );
    const opened = tab.nextLoad();
    await tab.press("Enter");
    await opened;
    must(
      await tab.evaluate(
        `document.activeElement === document.body && scrollY === 0`,
      ),
      "open a part without taking the focus or scrolling",
    );
    must(await tab.tabTo('a[href="#inspector"]', 30), "reach the skip link");
    await tab.press("Enter");
    must(await tab.tabTo('[name="business.trade"]'), "reach Trade");
    await tab.type(`lawns at ${String(width)}`);
    must(await tab.tabTo(SAVE, 200), "reach Save");
    must(await enter(status), "save, with the focus on the save line");
    must(await tab.evaluate(inView), "see the save line on the screen");
    must(
      (await trade()) === `lawns at ${String(width)}`,
      "save what was typed",
    );

    await tab.navigate(at("business"));
    must(
      await tab.evaluate(
        `document.activeElement === document.body && document.querySelector('#inspector [role="status"]') === null`,
      ),
      "load the part again with nothing said and no focus taken",
    );
    await elsewhere();
    must(await tab.tabTo('a[href="#inspector"]', 30), "reach the skip link");
    await tab.press("Enter");
    must(await tab.tabTo('[name="business.trade"]'), "reach Trade again");
    await tab.type(`hedges at ${String(width)}`);
    must(
      await enter(
        `document.activeElement.getAttribute("role") === "alert" && document.activeElement.textContent.includes("Someone else saved this site")`,
      ),
      "be refused, with the focus on the panel",
    );
    must((await trade()) === `lawns at ${String(width)}`, "save nothing yet");
    must(
      (await valueOf(tab, "business.trade")) === `hedges at ${String(width)}`,
      "keep what was typed",
    );
    must(await tab.tabTo('[role="alert"] a[target="_blank"]'), "reach theirs");
    must(
      await tab.tabTo('[role="alert"] button[value="overwrite"]'),
      "reach Save mine",
    );
    must(await enter(status), "save over theirs, with the focus on the line");
    must(await tab.evaluate(inView), "see the second save line");
    must((await trade()) === `hedges at ${String(width)}`, "save mine");
    report(
      told.length === 0,
      `by keyboard alone at ${String(width)}px, JavaScript ${on ? "on" : "off"}: pick a part, edit, save, and save over a conflict${told.length === 0 ? "" : `; couldn't: ${told.join("; ")}`}`,
    );
  }

  // --- a save on a phone with JavaScript off: the line is in view ---------------
  await tab.width(375);
  await tab.navigate(at("business"));
  const loaded = tab.nextLoad();
  await press(tab, "save");
  await loaded;
  // The browser gives `autofocus` the focus on its next frame after the load.
  await until(tab, "document.activeElement !== document.body");
  const where = (await tab.evaluate(`(() => {
    const line = document.activeElement, box = line.getBoundingClientRect();
    const stage = document.querySelector("main iframe").getBoundingClientRect();
    return { said: line.textContent, role: line.getAttribute("role"), top: box.top, bottom: box.bottom, under: stage.bottom, high: innerHeight };
  })()`)) as {
    said: string;
    role: string;
    top: number;
    bottom: number;
    under: number;
    high: number;
  };
  await scripts(true);
  report(
    where.role === "status" &&
      /^Saved as version \d+\. The preview shows it\.$/.test(where.said) &&
      where.top >= Math.max(0, where.under) &&
      where.bottom <= where.high,
    `after a save on a phone with JavaScript off, the focused line is in view below the preview (${where.said.slice(0, 60)} ${String(Math.round(where.top))} to ${String(Math.round(where.bottom))} of ${String(where.high)}px)`,
  );

  // --- every state: axe, target sizes, sideways scroll ----------------------------
  const empty = String(
    (
      await api(stack, token, `/v1/clients/${clientId}/sites`, {
        name: "Empty",
      })
    ).id,
  );
  const states: readonly (readonly [string, () => Promise<unknown>])[] = [
    ["no part", () => tab.navigate(at())],
    ["no version", () => tab.navigate(at(undefined, empty))],
    ["business", () => tab.navigate(at("business"))],
    ["a page", () => tab.navigate(at("page:quote"))],
    ["the media", () => tab.navigate(at("media"))],
    ["the look", () => tab.navigate(at("look"))],
    ["the main button", () => tab.navigate(at("action"))],
    ["the sections", () => tab.navigate(at("sections:quote"))],
    [
      "the picker and the file form open",
      () =>
        tab.evaluate(
          `document.querySelectorAll("main nav details, main nav + details").forEach((details) => { details.open = true; })`,
        ),
    ],
    [
      "saved",
      async () => {
        await tab.navigate(at("business"));
        await press(tab, "save");
        return until(
          tab,
          `document.querySelector('#inspector [role="status"]')?.textContent.startsWith("Saved as") ?? false`,
        );
      },
    ],
    [
      "refused",
      async () => {
        await tab.navigate(at("business"));
        await fill(tab, { "business.tagline": "" });
        await press(tab, "save");
        return until(
          tab,
          `document.activeElement.getAttribute("role") === "alert"`,
        );
      },
    ],
    [
      "in conflict",
      async () => {
        await tab.navigate(at("business"));
        await elsewhere();
        await press(tab, "save");
        return until(
          tab,
          `document.activeElement.textContent.includes("Someone else saved this site")`,
        );
      },
    ],
  ];
  const faults: string[] = [];
  const sizes: string[] = [];
  const sideways: string[] = [];
  let conflict = "";
  for (const [name, reach] of states) {
    await tab.width(1280);
    if ((await reach()) === false) faults.push(`${name}: never reached`);
    if (name === "in conflict") {
      // The Save button fades from primary to secondary.
      await until(tab, "document.getAnimations().length === 0");
      conflict = await tab.text(`(() => {
        const look = (selector, ...names) => {
          const style = getComputedStyle(document.querySelector(selector));
          return names.map((name) => style[name]).join(" ");
        };
        return [
          look('#inspector [role="alert"]', "backgroundColor", "borderLeftWidth", "borderLeftColor"),
          look('#inspector button[value="overwrite"]', "backgroundColor"),
          look(${JSON.stringify(SAVE)}, "backgroundColor"),
        ].join(" | ");
      })()`);
    }
    for (const width of [320, 375, 768, 1024, 1280]) {
      await tab.width(width);
      const fits = await tab.evaluate(
        "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(document.documentElement.scrollWidth <= document.documentElement.clientWidth))))",
      );
      if (fits !== true) sideways.push(`${name} at ${String(width)}px`);
      if (width === 320 || width === 768) continue;
      for (const found of await axe())
        faults.push(`${name} at ${String(width)}px: ${found}`);
      // A link in the error summary is a line of text; everything else that
      // is pressed or typed in is a target. One on several lines, and a
      // text area, may be taller than the most a desktop gives one line.
      sizes.push(
        ...(
          await list(`[...document.querySelectorAll("main :is(a, button, input, select, summary)")]
            .filter((element) => !/^(hidden|checkbox|radio)$/.test(element.type) && element.getAttribute("aria-hidden") !== "true")
            .filter((element) => element.checkVisibility() && element.getAttribute("href") !== "#inspector" && !element.closest('[role="alert"] li a'))
            .map((element) => {
              const words = document.createRange();
              words.selectNodeContents(element);
              const lines = new Set([...words.getClientRects()].map((rect) => Math.round(rect.bottom / 12))).size;
              return [element.textContent || element.name, Math.round(element.getBoundingClientRect().height * 10) / 10, lines];
            })
            .filter(([, height, lines]) => ${width < 768 ? "height < 44" : "height < 32 || (height > 40 && lines < 2)"})
            .map(([name, height]) => name + " " + height + "px")`)
        ).map((found) => `${name} at ${String(width)}px: ${found}`),
      );
    }
  }
  report(
    faults.length === 0,
    `axe, with contrast, on ${String(states.length)} states of the workspace at 1280, 1024 and 375px: ${faults.length === 0 ? "nothing wrong" : faults.slice(0, 5).join("; ")}`,
  );
  report(
    sizes.length === 0,
    `targets are 44px or more on a phone and 32 to 40px above${sizes.length === 0 ? "" : `: ${sizes.slice(0, 8).join("; ")}`}`,
  );
  report(
    sideways.length === 0,
    `no state of the workspace scrolls sideways from 320 to 1280px${sideways.length === 0 ? "" : `: ${sideways.join(", ")}`}`,
  );
  report(
    conflict ===
      "rgb(251, 240, 219) 4px rgb(138, 83, 0) | rgb(15, 94, 91) | rgb(255, 255, 255)",
    `a conflict is a warning, with saving mine the one primary button (${conflict})`,
  );

  // --- reduced motion ---------------------------------------------------------------
  const moving = `[...document.querySelectorAll("main *")].filter((element) => parseFloat(getComputedStyle(element).transitionDuration) > 0).length`;
  await tab.navigate(at("business"));
  const usually = Number(await tab.evaluate(moving));
  await tab.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  const reduced = Number(await tab.evaluate(moving));
  await tab.send("Emulation.setEmulatedMedia", { features: [] });
  report(
    usually > 0 && reduced === 0,
    `nothing in the workspace moves under reduced motion (${String(usually)} transitions, then ${String(reduced)})`,
  );
  await tab.width(375);
}
