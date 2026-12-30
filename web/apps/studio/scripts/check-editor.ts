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
  tabTo(selector: string): Promise<boolean>;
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
    const form = document.querySelector("main form");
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
    `document.querySelector('main form [role="status"]')?.textContent.includes("Saved as version 2.") ?? false`,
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
  await tab.navigate(edit("business"));
  const reached = await tab.tabTo('[name="business.trade"]');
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
    `document.querySelector('main form [role="status"]')?.textContent.includes("Saved as version 7.") ?? false`,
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
    `document.querySelector('main form [role="status"]')?.textContent.includes("Saved as version 2.") ?? false`,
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
  return { editPaths };
}
