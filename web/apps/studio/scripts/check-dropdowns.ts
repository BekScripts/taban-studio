/**
 * What a dropdown shows, and what is stored, after a form is answered, for
 * `make check-studio-browser` (`check-browser.ts` calls `checkDropdowns`).
 *
 * React resets a form after its server action, and a plain `<select>` then
 * went back to its first choice, which the next Save stored (#86, F1). For
 * the intake, the content editor, the look and a page's sections, with
 * JavaScript on and off, a choice is made with a key press, and:
 *
 * - a refused save shows the choice that was sent;
 * - a save shows it, and the API holds it;
 * - saving again with nothing touched makes a new version with it still;
 * - a save refused because someone else saved shows the choice that was sent,
 *   and "Save mine" stores it.
 *
 * The new-client form has no saved answer (a save goes to the client's page)
 * and no conflict: a refused one keeps its choice, and it is the one stored.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import type { Tab } from "@taban/headless-chrome";

import { ROOT } from "./test-stack.ts";
import type { Stack } from "./test-stack.ts";

type Report = (ok: boolean, line: string) => void;
type Json = Record<string, unknown>;

/** The tab `check-browser.ts` drives, with what this check needs of it. */
type DropdownTab = Tab & {
  width(width: number): Promise<void>;
  nextLoad(): Promise<void>;
  text(expression: string): Promise<string>;
  letter(letter: string): Promise<void>;
};

/** One form's dropdown, and how to have its form refused. */
interface Dropdown {
  readonly what: string;
  readonly url: string;
  readonly name: string;
  /** Sets fields so the save is refused, and back again. */
  readonly spoil: Readonly<Record<string, string | boolean>>;
  readonly mend: Readonly<Record<string, string | boolean>>;
  /** The newest version's number, and the value it holds for the dropdown. */
  readonly stored: () => Promise<{
    readonly number: number;
    readonly value: unknown;
  }>;
  /** Saves the newest version again through the API, as someone else would. */
  readonly saveElsewhere: () => Promise<void>;
}

/** The form being checked: with a part open, a site's page has two. */
const FORM = `(document.querySelector("#inspector form") ?? document.querySelector("main form"))`;

async function until(tab: Tab, expression: string): Promise<boolean> {
  for (let tries = 0; tries < 150; tries++) {
    if ((await tab.evaluate(expression)) === true) return true;
    await sleep(100);
  }
  return false;
}

function shows(tab: DropdownTab, name: string): Promise<string> {
  return tab.text(`${FORM}.elements.namedItem(${JSON.stringify(name)}).value`);
}

async function fill(
  tab: Tab,
  fields: Readonly<Record<string, string | boolean>>,
): Promise<void> {
  await tab.evaluate(`(() => {
    for (const [name, value] of Object.entries(${JSON.stringify(fields)})) {
      const control = ${FORM}.querySelector('[name="' + name + '"]');
      if (typeof value === "boolean") control.checked = value;
      else control.value = value;
    }
  })()`);
}

/**
 * Chooses another option as a person does at the keyboard: focus, then the
 * start of its name. Returns the value now shown.
 */
async function choose(tab: DropdownTab, name: string): Promise<string> {
  const found = (await tab.evaluate(`(() => {
    const select = ${FORM}.elements.namedItem(${JSON.stringify(name)});
    const other = [...select.options].find((option) =>
      !["", select.value].includes(option.value) && /^[a-z]{2}/i.test(option.label));
    select.focus();
    return other === undefined ? null : { label: other.label, value: other.value };
  })()`)) as { readonly label: string; readonly value: string } | null;
  if (found === null) throw new Error(`${name} has no option to choose by key`);
  let now = "";
  for (const letter of /^[a-z]+/i.exec(found.label)?.[0].toLowerCase() ?? "") {
    await tab.letter(letter);
    now = await shows(tab, name);
    if (now === found.value) return now;
  }
  throw new Error(`typing "${found.label}" chose ${now} in ${name}`);
}

/** Presses a form button, and waits for the answer to be on the page. */
async function answer(
  tab: DropdownTab,
  scripts: boolean,
  intent: string | undefined,
  expected: string,
): Promise<boolean> {
  const loaded = scripts ? undefined : tab.nextLoad();
  await tab.evaluate(
    `[...${FORM}.querySelectorAll(${JSON.stringify(
      intent === undefined
        ? "button[type=submit]"
        : `button[value=${JSON.stringify(intent)}]`,
    )})].at(-1).click()`,
  );
  await loaded;
  return until(tab, expected);
}

const REFUSED = `(${FORM}.querySelector('[role="alert"]')?.textContent.includes("first") ?? false)`;
const CONFLICT = `(${FORM}.querySelector('[role="alert"]')?.textContent.includes("Someone else saved") ?? false)`;
const savedAs = (number: number) =>
  `[...${FORM}.querySelectorAll('[role="status"]')].some((node) => node.textContent.includes("Saved as version ${String(number)}."))`;

/** Every answer to one dropdown's form; what went wrong, or nothing. */
async function answers(
  tab: DropdownTab,
  scripts: boolean,
  one: Dropdown,
): Promise<string[]> {
  const wrong: string[] = [];
  const expect = async (step: string, value: string, number?: number) => {
    const now = await shows(tab, one.name);
    if (now !== value) wrong.push(`${step} it shows ${now}, not ${value}`);
    if (number === undefined) return;
    const kept = await one.stored();
    if (kept.number !== number || kept.value !== value) {
      wrong.push(
        `${step} version ${String(kept.number)} holds ${String(kept.value)}, not version ${String(number)} with ${value}`,
      );
    }
  };
  const answered = async (step: string, intent: string, expected: string) => {
    if (!(await answer(tab, scripts, intent, expected)))
      wrong.push(`${step} the answer never came`);
  };

  const { number } = await one.stored();
  await tab.navigate(one.url);

  const first = await choose(tab, one.name);
  await fill(tab, one.spoil);
  await answered("refused,", "save", REFUSED);
  await expect("refused,", first);

  await fill(tab, one.mend);
  await answered("saved,", "save", savedAs(number + 1));
  await expect("saved,", first, number + 1);

  await answered("saved again untouched,", "save", savedAs(number + 2));
  await expect("saved again untouched,", first, number + 2);

  const second = await choose(tab, one.name);
  await one.saveElsewhere();
  await answered("in a conflict,", "save", CONFLICT);
  await expect("in a conflict,", second);

  await answered("saved as mine,", "overwrite", savedAs(number + 4));
  await expect("saved as mine,", second, number + 4);

  await answered("mine saved again,", "save", savedAs(number + 5));
  await expect("mine saved again,", second, number + 5);
  return wrong;
}

export async function checkDropdowns(options: {
  readonly tab: DropdownTab;
  readonly stack: Stack;
  readonly origin: string;
  readonly token: string;
  readonly report: Report;
}): Promise<void> {
  const { tab, stack, origin, token, report } = options;

  const api = async (path: string, body?: unknown): Promise<Json> => {
    const response = await fetch(`${stack.base_url}/v1${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok)
      throw new Error(`${path} answered ${String(response.status)}`);
    return (await response.json()) as Json;
  };

  const client = String(
    (
      await api("/clients", {
        name: "Dropdown Check Fixtures",
        business_kind: "home_services",
        status: "active",
      })
    ).id,
  );
  const site = String(
    (await api(`/clients/${client}/sites`, { name: "clovermint-lawn-co" })).id,
  );
  const file = JSON.parse(
    await readFile(
      join(ROOT, "fixtures/sites/clovermint-lawn-co/site.json"),
      "utf8",
    ),
  ) as { theme: Json };
  // Its own colour would have to suit every palette chosen here.
  delete file.theme.primary_colour;
  await api(`/sites/${site}/versions`, {
    base_version_id: null,
    site_file: file,
  });

  interface SiteFile {
    readonly business: { readonly kind: string };
    readonly theme: { readonly palette?: string };
    readonly pages: readonly {
      readonly sections: readonly { readonly layout: string }[];
    }[];
  }
  interface Version {
    readonly id: string;
    readonly number: number;
    readonly site_file: SiteFile;
  }
  const newest = async () =>
    (await api(`/sites/${site}`)).current_version as Version;
  const onSite = (
    what: string,
    part: string,
    page: string,
    name: string,
    value: (siteFile: SiteFile) => unknown,
    spoil: Dropdown["spoil"],
    mend: Dropdown["mend"],
  ): Dropdown => ({
    what,
    url: `${origin}/sites/${site}?${new URLSearchParams({ part, page }).toString()}`,
    name,
    spoil,
    mend,
    stored: async () => {
      const { number, site_file } = await newest();
      return { number, value: value(site_file) };
    },
    saveElsewhere: async () => {
      const { id, site_file } = await newest();
      await api(`/sites/${site}/versions`, { base_version_id: id, site_file });
    },
  });

  interface IntakeVersion {
    readonly id: string;
    readonly number: number;
    readonly intake: {
      readonly business?: { readonly kind?: { readonly value?: string } };
    };
  }
  const intake = async () =>
    (await api(`/clients/${client}/intake`)).current as IntakeVersion | null;

  const dropdowns: readonly Dropdown[] = [
    {
      what: "the intake's kind of business",
      url: `${origin}/clients/${client}/intake/edit`,
      name: "business.kind",
      spoil: { "contact.phone": "12" },
      mend: { "contact.phone": "" },
      stored: async () => {
        const current = await intake();
        return {
          number: current?.number ?? 0,
          value: current?.intake.business?.kind?.value,
        };
      },
      saveElsewhere: async () => {
        const current = await intake();
        await api(`/clients/${client}/intake/versions`, {
          base_version_id: current?.id ?? null,
          intake: current?.intake,
        });
      },
    },
    onSite(
      "the content editor's kind of business",
      "business",
      "",
      "business.kind",
      (siteFile) => siteFile.business.kind,
      { "business.name": "" },
      { "business.name": "Clovermint Lawn Co." },
    ),
    onSite(
      "the look's palette",
      "look",
      "",
      "theme.palette",
      (siteFile) => siteFile.theme.palette,
      { "theme.primary_colour": "#12" },
      { "theme.primary_colour": "" },
    ),
    // The main button asks for a quote, so its form can't be hidden.
    onSite(
      "a section's layout",
      "sections:quote",
      "quote",
      "pages[1].sections[0].layout",
      (siteFile) => siteFile.pages[1]?.sections[0]?.layout,
      { "pages[1].sections[0].hidden": true },
      { "pages[1].sections[0].hidden": false },
    ),
  ];

  await tab.width(1280);
  for (const scripts of [true, false]) {
    const js = `with JavaScript ${scripts ? "on" : "off"}`;
    await tab.send("Emulation.setScriptExecutionDisabled", { value: !scripts });

    await tab.navigate(`${origin}/clients/new`);
    const kind = await choose(tab, "business_kind");
    await answer(tab, scripts, undefined, REFUSED);
    const kept = await shows(tab, "business_kind");
    await fill(tab, { name: `Larkmoor Dropdowns ${scripts ? "A" : "B"}` });
    const added = await answer(
      tab,
      scripts,
      undefined,
      `/^\\/clients\\/[0-9a-f-]{36}$/.test(location.pathname)`,
    );
    const path = await tab.text("location.pathname");
    const saved = added ? (await api(path)).business_kind : "nothing";
    report(
      kept === kind && saved === kind,
      `${js}, a refused new client keeps the kind of business chosen, and it is the one stored (chose ${kind}, shows ${kept}, stored ${String(saved)})`,
    );

    for (const one of dropdowns) {
      const wrong = await answers(tab, scripts, one);
      report(
        wrong.length === 0,
        `${js}, ${one.what} stays as chosen when refused, saved, saved again untouched and in a conflict, and is what the API holds${wrong.length === 0 ? "" : `: ${wrong.join("; ")}`}`,
      );
    }
  }
  await tab.send("Emulation.setScriptExecutionDisabled", { value: false });
}
