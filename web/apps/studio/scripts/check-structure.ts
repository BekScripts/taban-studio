/**
 * The structure controls in a real browser, for `make check-studio-browser`
 * (`check-browser.ts` calls `checkStructure`). On a phone-sized window, with a
 * fixture site saved through the API, it checks that:
 *
 * - with JavaScript on, each control saves (the look, the main button, a
 *   page's sections), and the preview frame moves to the new version without
 *   a reload;
 * - with JavaScript on, the colour panel and a removal's question take focus;
 * - with JavaScript off, each control saves: a move, a hide, an add and a
 *   confirmed removal, the main button, and a colour fixed through the panel;
 * - every control is at least 44px tall, and the add form is reached by
 *   keyboard alone;
 * - a section is added, moved and removed, and each saved, by keyboard alone,
 *   with JavaScript on and off;
 * - axe finds nothing wrong on each structure part, with the panel and the
 *   question shown, colour contrast included, on a phone and at 1024 and
 *   1280px.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";

import type { Tab } from "@taban/headless-chrome";

import { ROOT } from "./test-stack.ts";
import type { Stack } from "./test-stack.ts";

type Report = (ok: boolean, line: string) => void;

/** The tab `check-browser.ts` drives, with what this check needs of it. */
type StructureTab = Tab & {
  width(width: number): Promise<void>;
  nextLoad(): Promise<void>;
  text(expression: string): Promise<string>;
  press(key: "Tab" | "Enter"): Promise<void>;
  letter(letter: string): Promise<void>;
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

/** The current version of a site, from the API. */
async function current(
  stack: Stack,
  token: string,
  siteId: string,
): Promise<{
  readonly id: string;
  readonly number: number;
  readonly site_file: {
    readonly primary_action: string;
    readonly theme: Record<string, unknown>;
    readonly pages: readonly {
      readonly sections: readonly {
        readonly type: string;
        readonly hidden?: boolean;
      }[];
    }[];
  };
}> {
  const site = await api(stack, token, `/v1/sites/${siteId}`);
  return site.current_version as Awaited<ReturnType<typeof current>>;
}

/** Waits until `expression` is true in the tab, for up to 15 seconds. */
async function until(tab: Tab, expression: string): Promise<boolean> {
  for (let tries = 0; tries < 150; tries++) {
    if ((await tab.evaluate(expression)) === true) return true;
    await sleep(100);
  }
  return false;
}

/** Sets fields by name; a radio or a box by its value. */
async function fill(
  tab: Tab,
  fields: Readonly<Record<string, string | boolean>>,
): Promise<void> {
  await tab.evaluate(`(() => {
    const fields = ${JSON.stringify(fields)};
    const form = document.querySelector("#inspector form");
    for (const [name, value] of Object.entries(fields)) {
      for (const control of form.querySelectorAll('[name="' + name + '"]')) {
        if (control.type === "radio") control.checked = control.value === value;
        else if (control.type === "checkbox") control.checked = value === true;
        else control.value = value;
      }
    }
  })()`);
}

/** Presses the form's visible button for an intent. */
async function press(tab: Tab, intent: string): Promise<void> {
  await tab.evaluate(
    `[...document.querySelectorAll('main form button[value=${JSON.stringify(intent)}]')].at(-1).click()`,
  );
}

/** Presses a button and waits for the page it posts to: JavaScript off. */
async function pressAndLoad(tab: StructureTab, intent: string): Promise<void> {
  const loaded = tab.nextLoad();
  await press(tab, intent);
  await loaded;
}

/** Whether the page's text holds `text`. */
async function says(tab: StructureTab, text: string): Promise<boolean> {
  return (await tab.text("document.body.innerText")).includes(text);
}

/** Waits for the form's status to say `text`. */
function status(tab: Tab, text: string): Promise<boolean> {
  return until(
    tab,
    `[...document.querySelectorAll('main form [role="status"]')].some((node) => node.textContent.includes(${JSON.stringify(text)}))`,
  );
}

/** Waits for the preview frame to show a version. */
function framed(tab: Tab, versionId: string): Promise<boolean> {
  return until(
    tab,
    `document.querySelector("main iframe")?.getAttribute("src")?.includes(${JSON.stringify(versionId)}) ?? false`,
  );
}

/** The controls under 44px tall in the form. */
async function small(tab: Tab): Promise<string[]> {
  const found = await tab.evaluate(`[...document.querySelectorAll(
      "main form button:not([aria-hidden]), main form input:not([type=hidden]):not([type=checkbox]):not([type=radio]), main form select, main form textarea, main form summary, main form label:has(input[type=checkbox]), main form label:has(input[type=radio]), main form a"
    )].filter((element) => {
      const box = element.getBoundingClientRect();
      return box.height > 0 && box.height < 44;
    }).map((element) => element.outerHTML.slice(0, 80))`);
  return Array.isArray(found) ? found.map(String) : ["(no answer)"];
}

export async function checkStructure(options: {
  readonly tab: StructureTab;
  readonly stack: Stack;
  readonly origin: string;
  readonly token: string;
  readonly report: Report;
  readonly axe: () => Promise<string[]>;
}): Promise<{ readonly structurePaths: readonly string[] }> {
  const { tab, stack, origin, token, report, axe } = options;

  const client = await api(stack, token, "/v1/clients", {
    name: "Structure Check Fixtures",
    business_kind: "home_services",
    status: "active",
  });
  const site = await api(
    stack,
    token,
    `/v1/clients/${String(client.id)}/sites`,
    { name: "clovermint-lawn-co" },
  );
  const siteId = String(site.id);
  await api(stack, token, `/v1/sites/${siteId}/versions`, {
    base_version_id: null,
    site_file: JSON.parse(
      await readFile(
        join(ROOT, "fixtures/sites/clovermint-lawn-co/site.json"),
        "utf8",
      ),
    ) as unknown,
  });
  const at = (part: string, page = "") =>
    `${origin}/sites/${siteId}?${new URLSearchParams({ part, page, width: "375" }).toString()}`;
  const now = () => current(stack, token, siteId);

  await tab.width(375);

  // --- JavaScript on: each control saves, and the preview follows ----------
  await tab.navigate(at("look"));
  await fill(tab, { "theme.motion": "lively" });
  await press(tab, "save");
  const lookSaved = await status(tab, "Saved as version 2.");
  const lookFramed = await framed(tab, (await now()).id);
  report(
    lookSaved &&
      lookFramed &&
      (await now()).site_file.theme.motion === "lively",
    "with JavaScript on, the look is saved, and the preview frame shows the new version",
  );

  await tab.navigate(at("look"));
  await fill(tab, { "theme.primary_colour": "#ffcc00" });
  await press(tab, "save");
  const panelFocused = await until(
    tab,
    `document.activeElement?.getAttribute("role") === "alert" && document.activeElement.textContent.includes("doesn't read well")`,
  );
  const panelAxe = await axe();
  const panelSmall = await small(tab);
  await press(tab, "use-shade");
  const shadeChosen = await status(
    tab,
    "Nothing is saved until you press Save.",
  );
  const unsaved = (await now()).number === 2;
  await press(tab, "save");
  const shadeSaved = await status(tab, "Saved as version 3.");
  report(
    panelFocused && shadeChosen && unsaved && shadeSaved,
    "with JavaScript on, a primary colour that doesn't read well takes focus, and is saved only after a choice and Save",
  );
  report(
    panelAxe.length === 0,
    `axe on the colour panel: ${panelAxe.length === 0 ? "nothing wrong" : panelAxe.join("; ")}`,
  );

  await tab.navigate(at("sections:"));
  await press(tab, "down:pages[0].sections[0]");
  const moved = await status(tab, "Nothing is saved until you press Save.");
  await press(tab, "save");
  const movedSaved = await status(tab, "Saved as version 4.");
  const movedFramed = await framed(tab, (await now()).id);
  report(
    moved &&
      movedSaved &&
      movedFramed &&
      (await now()).site_file.pages[0]?.sections[0]?.type === "highlights",
    "with JavaScript on, a moved section is saved, and the preview frame shows it",
  );

  await press(tab, "remove:pages[0].sections[7]");
  const asked = await until(
    tab,
    `document.activeElement?.getAttribute("role") === "alert" && document.activeElement.textContent.includes("Remove the")`,
  );
  const askedAxe = await axe();
  report(
    asked && (await now()).number === 4,
    "with JavaScript on, removing a section asks first, and the question takes focus",
  );
  report(
    askedAxe.length === 0,
    `axe on a removal's question: ${askedAxe.length === 0 ? "nothing wrong" : askedAxe.join("; ")}`,
  );
  await press(tab, "keep");
  await status(tab, "Kept it.");

  // --- JavaScript off: every control, by posting the page --------------------
  await tab.send("Emulation.setScriptExecutionDisabled", { value: true });

  await tab.navigate(at("action"));
  await fill(tab, { primary_action: "call" });
  await pressAndLoad(tab, "save");
  const actionSaved =
    (await says(tab, "Saved as version 5.")) &&
    (await now()).site_file.primary_action === "call";

  await tab.navigate(at("sections:"));
  await fill(tab, { "pages[0].sections[2].hidden": true });
  await pressAndLoad(tab, "save");
  const hidSaved =
    (await says(tab, "Saved as version 6.")) &&
    (await now()).site_file.pages[0]?.sections[2]?.hidden === true;

  await fill(tab, { new_section: "faq:accordion", new_section_at: "" });
  await pressAndLoad(tab, "add-section");
  const added = await says(tab, "Added an FAQ section.");
  await pressAndLoad(tab, "save");
  const addedSaved =
    (await says(tab, "Saved as version 7.")) &&
    (await now()).site_file.pages[0]?.sections.at(-1)?.type === "faq";

  const last = `pages[0].sections[${String(((await now()).site_file.pages[0]?.sections.length ?? 1) - 1)}]`;
  await pressAndLoad(tab, `remove:${last}`);
  const question = await says(tab, "Yes, remove it");
  await pressAndLoad(tab, `remove-confirmed:${last}`);
  await pressAndLoad(tab, "save");
  const removedSaved =
    (await says(tab, "Saved as version 8.")) &&
    (await now()).site_file.pages[0]?.sections.at(-1)?.type !== "faq";

  await tab.navigate(at("look"));
  await fill(tab, { "theme.primary_colour": "#ffcc00" });
  await pressAndLoad(tab, "save");
  const panelOff = await says(tab, "doesn't read well");
  await pressAndLoad(tab, "remove-primary");
  await pressAndLoad(tab, "save");
  const lookOff =
    (await says(tab, "Saved as version 9.")) &&
    // The API writes an override left out as null.
    (await now()).site_file.theme.primary_colour == null;

  await tab.send("Emulation.setScriptExecutionDisabled", { value: false });
  report(actionSaved, "with JavaScript off, the main button is saved");
  report(
    hidSaved,
    "with JavaScript off, a hidden section is saved, and kept in the file",
  );
  report(
    added && addedSaved,
    "with JavaScript off, a section is added and saved",
  );
  report(
    question && removedSaved,
    "with JavaScript off, removing a section asks first, and is saved once confirmed",
  );
  report(
    panelOff && lookOff,
    "with JavaScript off, a colour that doesn't read well is shown with its choices, and the choice is saved",
  );

  // --- keyboard, size and axe on each part ------------------------------------
  // From the last section's layout, Tab goes on to the add form.
  await tab.navigate(at("sections:"));
  await tab.evaluate(
    `[...document.querySelectorAll('main form select[name$=".layout"]')].at(-1).focus()`,
  );
  const reached = await tab.tabTo('[name="new_section"]');
  report(
    reached,
    "the add form is reached by keyboard alone, after the last section",
  );

  // --- add, move and remove, each saved, by keyboard alone ----------------------
  for (const [width, on] of [
    [1280, true],
    [375, false],
  ] as const) {
    await tab.width(width);
    await tab.send("Emulation.setScriptExecutionDisabled", { value: !on });
    const told: string[] = [];
    const must = (ok: unknown, step: string): void => {
      if (ok !== true) told.push(step);
    };
    /** Goes to a button by Tab, presses Enter and waits for what it says. */
    const push = async (intent: string, answer: string): Promise<void> => {
      must(
        await tab.tabTo(
          `#inspector button[value=${JSON.stringify(intent)}]:not([tabindex])`,
          250,
        ),
        `reach ${intent}`,
      );
      const loaded = on ? undefined : tab.nextLoad();
      await tab.press("Enter");
      await loaded;
      must(
        await until(
          tab,
          // A change to the form, which saves nothing, takes the focus only
          // where JavaScript can give it.
          on || !answer.startsWith("Nothing is saved")
            ? `/^(status|alert)$/.test(document.activeElement.getAttribute("role")) && document.activeElement.textContent.includes(${JSON.stringify(answer)})`
            : `[...document.querySelectorAll('#inspector [role="status"]')].some((line) => line.textContent.includes(${JSON.stringify(answer)}))`,
        ),
        `hear "${answer}" after ${intent}`,
      );
    };
    const types = async () =>
      ((await now()).site_file.pages[0]?.sections ?? []).map(
        (section) => section.type,
      );
    const before = await types();
    const end = `pages[0].sections[${String(before.length)}]`;
    const above = `pages[0].sections[${String(before.length - 1)}]`;

    await tab.navigate(at("sections:"));
    must(await tab.tabTo('a[href="#inspector"]', 30), "reach the skip link");
    await tab.press("Enter");
    must(await tab.tabTo('[name="new_section"]', 250), "reach the choice");
    // The FAQ is the first choice that starts with F.
    await tab.letter("f");
    await push("add-section", "Nothing is saved until you press Save.");
    await push("save", "Saved as version ");
    must(
      isDeepStrictEqual(await types(), [...before, "faq"]),
      "save the added section",
    );
    await push(`up:${end}`, "Nothing is saved until you press Save.");
    await push("save", "Saved as version ");
    must(
      isDeepStrictEqual(await types(), [
        ...before.slice(0, -1),
        "faq",
        ...before.slice(-1),
      ]),
      "save the moved section",
    );
    await push(`remove:${above}`, "Remove the");
    must((await types()).length === before.length + 1, "ask before removing");
    await push(
      `remove-confirmed:${above}`,
      "Nothing is saved until you press Save.",
    );
    await push("save", "Saved as version ");
    must(isDeepStrictEqual(await types(), before), "save the removal");
    report(
      told.length === 0,
      `by keyboard alone at ${String(width)}px, JavaScript ${on ? "on" : "off"}: a section is added, moved and removed, and each is saved${told.length === 0 ? "" : `; couldn't: ${told.join("; ")}`}`,
    );
  }
  await tab.send("Emulation.setScriptExecutionDisabled", { value: false });

  // --- axe on the panel and the question beside the preview ----------------------
  const beside: string[] = [];
  for (const [part, change, intent] of [
    ["look", { "theme.primary_colour": "#ffcc00" }, "save"],
    ["sections:", {}, "remove:pages[0].sections[1]"],
  ] as const) {
    await tab.width(1280);
    await tab.navigate(at(part));
    await fill(tab, change);
    await press(tab, intent);
    if (
      !(await until(
        tab,
        `document.activeElement.getAttribute("role") === "alert"`,
      ))
    )
      beside.push(`${part}: never asked`);
    for (const width of [1280, 1024]) {
      await tab.width(width);
      for (const found of await axe())
        beside.push(`${part} at ${String(width)}px: ${found}`);
    }
  }
  report(
    beside.length === 0,
    `axe on the colour panel and a removal's question at 1280 and 1024px: ${beside.length === 0 ? "nothing wrong" : beside.join("; ")}`,
  );
  await tab.width(375);

  const structurePaths = ["look", "action", "sections:", "sections:quote"].map(
    (part) => `/sites/${siteId}?${new URLSearchParams({ part }).toString()}`,
  );
  const tooSmall: string[] = [...panelSmall];
  for (const path of structurePaths) {
    await tab.navigate(`${origin}${path}`);
    tooSmall.push(...(await small(tab)));
    const found = await axe();
    report(
      found.length === 0,
      `axe on ${path}: ${found.length === 0 ? "nothing wrong" : found.join("; ")}`,
    );
  }
  report(
    tooSmall.length === 0,
    `every structure control is at least 44px tall${tooSmall.length > 0 ? `: ${tooSmall.join(", ")}` : ""}`,
  );
  return { structurePaths };
}
