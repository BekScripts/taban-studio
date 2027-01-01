/**
 * The team app in a real browser: `make check-studio-browser`.
 *
 * Builds the app, starts `scripts/serve_test_api.py` (the API and the fake
 * Supabase Auth, on 127.0.0.1) and `next start`, then drives the Chrome
 * already on the machine, headless, through the sign-in flows:
 *
 * - a signed-out visit lands on the login page;
 * - a wrong password is announced: the message has `role="alert"` and focus;
 * - signing in by keyboard alone (Tab, typing, Enter) reaches the home page,
 *   which shows the member's email and role;
 * - axe finds nothing wrong on the login and home pages, colour contrast
 *   included;
 * - the shell: the skip link comes first and moves focus past the bar; one
 *   focus ring on every kind of control; Clients is marked as current after
 *   a move without a page load; 44px targets on a phone and 32px on a
 *   desktop; transitions off when less motion is asked for; axe on the
 *   not-on-team and not-found pages and on the open Account menu; signing
 *   out by keyboard alone at 1280 and 375px, JavaScript on and off;
 * - on a phone-sized window, a client is added through the form with
 *   JavaScript on and again with it off; a refused form keeps what was
 *   typed, announces its errors and moves focus to them; axe finds nothing
 *   wrong on the clients pages;
 * - on the same window, a full intake is filled in and saved with JavaScript
 *   on, and its view tells known, not known and not applicable apart; with
 *   JavaScript off, a save made stale by someone else's is refused, keeps
 *   what was typed, and is saved as the newest version only when asked;
 * - the content editor (`check-editor.ts`), on a phone-sized window: saves
 *   with JavaScript on and off, a refused save, a stale save, an FAQ item
 *   added, a part saved unchanged, keyboard, 44px targets and axe;
 * - the structure controls (`check-structure.ts`), on a phone-sized window:
 *   the look, the main button and a page's sections saved with JavaScript on
 *   and off, the preview following, the colour panel and a removal's
 *   question, keyboard, 44px targets and axe;
 * - every form's dropdowns (`check-dropdowns.ts`), with JavaScript on and
 *   off: the choice stays through a refusal, a save, an untouched second
 *   save and a conflict, and is what the API holds;
 * - every form with the API down at Save (`check-outage.ts`), with JavaScript
 *   on and off: every control stays as typed, nothing reaches the API, and
 *   one Save stores it once the API is back;
 * - the management screens: the empty clients list; then, by keyboard alone
 *   at 1280px with JavaScript on and at 375px with it off, a client added,
 *   its intake refused, fixed and saved, a site added, and both actions of a
 *   stale save; axe, target sizes and field text sizes in every state; and
 *   the clients as a table from 768px or a list below it, never both;
 * - the site preview, with every fixture site (`check-preview.ts`): each
 *   width, JavaScript on and off; every link in the frame; live updates;
 *   and the sandbox, with script run inside the frame;
 * - no page scrolls sideways at 320, 375, 768, 1024 or 1280px, the site
 *   page at each preview width and names of 200 letters included;
 * - a session Supabase has revoked ends at the login page with its note;
 * - after signing out, the back button shows nothing protected;
 * - every request the browser made went to the app itself, and the console
 *   reported no content security policy violation on the app's own pages
 *   (the preview frame's refusals are what the sandbox check provokes).
 *
 * Then, on a team app and database of its own (#86):
 *
 * - every page in every state it can be in (`audit-states.ts`), each with
 *   axe, Chrome's accessibility tree, reflow and 200% zoom, target sizes,
 *   reduced motion, and one look and wording for each kind of message
 *   (`check-audit.ts`);
 * - every workflow and every page by keyboard alone, at 1280px, 375px and
 *   200% zoom, with JavaScript on and off (`check-keyboard.ts`).
 *
 * It needs Chrome and the Python environment, so it is a command, not part
 * of `make check`, like `make check-reflow`. It prints one line per check
 * and exits 1 if any failed.
 *
 * Usage:
 *   node scripts/check-browser.ts [--chrome <path to Chrome>]
 *     [--audit] [--keyboard] only these parts, while working on a screen
 *     [--pictures <folder>]  only the pictures for a review (`audit-pictures.ts`)
 */
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

import { closeChrome, findChrome, launchChrome } from "@taban/headless-chrome";

import { startApiProxy } from "./api-proxy.ts";
import type { ApiProxy } from "./api-proxy.ts";
import { takePictures } from "./audit-pictures.ts";
import type { Audit } from "./audit-states.ts";
import { checkAudit } from "./check-audit.ts";
import { checkDropdowns } from "./check-dropdowns.ts";
import { checkOutage } from "./check-outage.ts";
import { checkEditor } from "./check-editor.ts";
import { checkKeyboard } from "./check-keyboard.ts";
import { checkStructure } from "./check-structure.ts";
import { checkPreview } from "./check-preview.ts";
import { StudioTab } from "./studio-tab.ts";
import { APP_DIR, NEXT, startTestStack } from "./test-stack.ts";
import type { FakeAccount, Stack } from "./test-stack.ts";

/** Each part's own Chrome: the workflows, the audit, the keyboard walks. */
const DEBUG_PORTS = { flows: 9447, audit: 9448, keyboard: 9449 };
const WIDTHS = [320, 375, 768, 1024, 1280];

const results: { readonly ok: boolean; readonly line: string }[] = [];

function report(ok: boolean, line: string): void {
  results.push({ ok, line });
  console.log(`${ok ? "ok  " : "FAIL"} ${line}`);
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => {
        resolve(port);
      });
    });
  });
}

function run(
  args: readonly string[],
  env: Record<string, string | undefined>,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(NEXT, args, {
      cwd: APP_DIR,
      // A plain record: Next's types make NODE_ENV required on ProcessEnv.
      env: env as NodeJS.ProcessEnv,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let log = "";
    child.stdout.on("data", (chunk: Buffer) => (log += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (log += chunk.toString()));
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`next ${args.join(" ")} failed:\n${log}`));
    });
  });
}

async function waitUntilUp(url: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not listening yet
    }
    await sleep(100);
  }
  throw new Error(`${url} never answered.`);
}

async function fake(stack: Stack, path: string, body?: unknown): Promise<void> {
  await fetch(`${stack.supabase_url}/__fake__/${path}`, {
    method: "POST",
    body: JSON.stringify(body ?? {}),
  });
}

async function axeViolations(
  tab: StudioTab,
  source: string,
  /** Leave frames out: the preview's is a client site, not the app. */
  frames = true,
): Promise<string[]> {
  await tab.evaluate(source);
  const found = await tab.evaluate(
    `axe.run(document, { iframes: ${String(frames)} }).then((r) => r.violations.map((v) => v.id + ": " + v.help))`,
  );
  return Array.isArray(found) ? found.map(String) : ["axe did not run"];
}

/** Waits until `expression` is true in the page, for up to 15 seconds. */
async function waitFor(tab: StudioTab, expression: string): Promise<boolean> {
  for (let tries = 0; tries < 150; tries++) {
    if ((await tab.evaluate(expression)) === true) return true;
    await sleep(100);
  }
  return false;
}

/** Types into the new-client form's fields, as set values, then presses Add. */
async function fillClientForm(
  tab: StudioTab,
  fields: Readonly<Record<string, string>>,
): Promise<void> {
  await tab.evaluate(`(() => {
    const fields = ${JSON.stringify(fields)};
    for (const [name, value] of Object.entries(fields)) {
      const control = document.querySelector("main form [name='" + name + "']:not([type=radio])");
      if (control) control.value = value;
    }
    document.querySelector("main form button[type=submit]").click();
  })()`);
}

/** Sets the intake form's fields by name: text, choices and boxes alike. */
async function fillIntake(
  tab: StudioTab,
  fields: Readonly<Record<string, string>>,
): Promise<void> {
  await tab.evaluate(`(() => {
    const fields = ${JSON.stringify(fields)};
    const form = document.querySelector("main form");
    for (const [name, value] of Object.entries(fields)) {
      for (const control of form.querySelectorAll('[name="' + name + '"]')) {
        if (control.type === "checkbox") control.checked = value === "on";
        else if (control.type === "radio") control.checked = control.value === value;
        else control.value = value;
      }
    }
  })()`);
}

/** Presses a submit button of the intake form, the visible one for its value. */
async function press(tab: StudioTab, value: string): Promise<void> {
  await tab.evaluate(
    `[...document.querySelectorAll('main form button[value="${value}"]')].at(-1).click()`,
  );
}

/** An access token for the API, as another device signed in as `user` has. */
async function apiToken(stack: Stack, user: FakeAccount): Promise<string> {
  const response = await fetch(
    `${stack.supabase_url}/auth/v1/token?grant_type=password`,
    {
      method: "POST",
      headers: {
        apikey: stack.publishable_key,
        "content-type": "application/json",
      },
      body: JSON.stringify({ email: user.email, password: user.password }),
    },
  );
  const body = (await response.json()) as { access_token?: string };
  if (body.access_token === undefined) throw new Error("no access token");
  return body.access_token;
}

/** Saves a client's intake through the API: someone else, on another device. */
async function saveElsewhere(
  stack: Stack,
  token: string,
  clientId: string,
): Promise<number> {
  const headers = {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
  };
  const url = `${stack.base_url}/v1/clients/${clientId}/intake`;
  const read = (await (await fetch(url, { headers })).json()) as {
    current: { id: string; intake: Record<string, unknown> } | null;
  };
  const saved = await fetch(`${url}/versions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      base_version_id: read.current?.id ?? null,
      intake: { ...read.current?.intake, notes: "Saved on another device." },
    }),
  });
  return saved.status;
}

const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri"];

/** A complete intake, as the form's fields. */
const INTAKE: Readonly<Record<string, string>> = {
  "business.trade": "gutter cleaner",
  "business.serves": "on_site",
  "business.address.none": "on",
  "business.service_areas": "Springfield\nChatham",
  "contact.phone": "555 555 0199",
  "contact.lead_email": "leads@fernbrook.example",
  "contact.booking_url.none": "on",
  "services.0.name": "Gutter cleaning",
  "services.0.price": "from $90",
  "services.1.name": "Repairs",
  "services.1.price.none": "on",
  ...Object.fromEntries(
    WEEKDAYS.flatMap((day) => [
      [`hours.${day}.opens`, "08:00"],
      [`hours.${day}.closes`, "17:00"],
    ]),
  ),
  "hours.sat.closed": "on",
  "hours.sun.closed": "on",
  "presence.website.none": "on",
  "presence.facebook": "https://facebook.example/fernbrook",
  package: "business_site",
};

const NEW_CLIENT = {
  name: "Fernbrook Gutters",
  business_kind: "home_services",
  phone: "(555) 555-0123",
};

async function signInByKeyboard(
  tab: StudioTab,
  origin: string,
  user: FakeAccount,
): Promise<boolean> {
  await tab.navigate(`${origin}/login`);
  const reachedEmail = await tab.tabTo("#email");
  await tab.type(user.email);
  const reachedPassword = await tab.tabTo("#password");
  await tab.type(user.password);
  const loaded = tab.nextLoad();
  await tab.press("Enter");
  await loaded;
  return reachedEmail && reachedPassword;
}

/** An address in the team app that has no client: not found, inside the shell. */
const NO_CLIENT = "/clients/00000000-0000-4000-8000-000000000000";
const SIGN_OUT = 'form[action="/auth/sign-out"] button';

/** What the focused element's outline looks like, once its styles settle. */
function focusRing(tab: StudioTab): Promise<string> {
  return tab.text(`(() => {
    const style = getComputedStyle(document.activeElement);
    return [style.outlineStyle, style.outlineWidth, style.outlineOffset, style.outlineColor].join(" ");
  })()`);
}

/** The visible controls whose height isn't from `least` to `most` pixels. */
async function wrongHeights(
  tab: StudioTab,
  selector: string,
  least: number,
  most: number,
): Promise<string[]> {
  const found =
    await tab.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})]
    .filter((element) => element.checkVisibility())
    .map((element) => [element.textContent || element.id, element.getBoundingClientRect().height])
    .filter(([, height]) => height < ${String(least)} || height > ${String(most)})
    .map(([name, height]) => name + " " + height + "px")`);
  return Array.isArray(found) ? found.map(String) : ["not measured"];
}

/** The shell every team page sits in, from a signed-in member at 1280px. */
async function checkShell(
  tab: StudioTab,
  origin: string,
  user: FakeAccount,
  axe: () => Promise<string[]>,
): Promise<void> {
  // --- the skip link, and the focus ring ------------------------------------
  const ring = "solid 3px 2px rgb(15, 94, 91)";
  const rings: [string, string][] = [];
  await tab.navigate(`${origin}/`);
  await tab.press("Tab");
  const firstStop = await tab.text(
    "document.activeElement.getBoundingClientRect().top >= 0 ? document.activeElement.textContent : ''",
  );
  rings.push(["a link", await focusRing(tab)]);
  await tab.press("Enter");
  const moved = await tab.evaluate(`document.activeElement?.id === "main"`);
  await tab.press("Tab");
  const inside = await tab.evaluate(
    `document.querySelector("main a, main button, main input") === document.activeElement`,
  );
  report(
    firstStop === "Skip to content" && moved === true && inside === true,
    `the first Tab reaches the skip link, Enter moves focus to main, and Tab goes on inside it ("${firstStop}")`,
  );

  await tab.navigate(`${origin}/`);
  await tab.tabTo(SIGN_OUT);
  rings.push(["a button", await focusRing(tab)]);
  await tab.width(375);
  await tab.navigate(`${origin}/`);
  await tab.tabTo("summary");
  rings.push(["the Account menu", await focusRing(tab)]);
  await tab.navigate(`${origin}/login`);
  await tab.tabTo("#email");
  rings.push(["a field", await focusRing(tab)]);
  const odd = rings.filter(([, found]) => found !== ring);
  report(
    odd.length === 0,
    `one focus ring on a link, a button, a field and the Account menu${odd.map(([name, found]) => `; ${name}: ${found}`).join("")}`,
  );

  // --- sizes -----------------------------------------------------------------
  const controls =
    "header a, header button, header summary, main a, main button, main input:not([type=hidden])";
  const wrong: string[] = [];
  for (const [width, selector, least, most] of [
    [375, controls, 44, 56],
    [1280, controls, 32, 56],
    [1280, "header button, main button, main input:not([type=hidden])", 32, 40],
  ] as const) {
    await tab.width(width);
    for (const path of ["/", "/login", "/not-on-team"]) {
      await tab.navigate(`${origin}${path}`);
      await tab.evaluate(
        `document.querySelector("header details")?.setAttribute("open", "")`,
      );
      wrong.push(...(await wrongHeights(tab, selector, least, most)));
    }
  }
  report(
    wrong.length === 0,
    `the shell's, home page's and sign-in's controls are at least 44px tall on a phone, and buttons and fields 32 to 40px on a desktop${wrong.length > 0 ? `: ${wrong.join(", ")}` : ""}`,
  );

  // --- where you are, after a move with no page load --------------------------
  await tab.navigate(`${origin}/`);
  const link = `document.querySelector('nav[aria-label="Main"] a')`;
  const before = await tab.evaluate(`${link}.getAttribute("aria-current")`);
  await tab.evaluate(`window.stillHere = true; ${link}.click()`);
  const marked = await waitFor(
    tab,
    `location.pathname === "/clients" && ${link}.getAttribute("aria-current") === "page"`,
  );
  const same = await tab.evaluate("window.stillHere === true");
  report(
    before === null && marked && same === true,
    "Clients is marked as the current page after moving there without a page load",
  );

  // --- less motion -----------------------------------------------------------
  const motion = `(() => {
    const style = getComputedStyle(document.querySelector("main a"));
    return style.transitionProperty + " " + parseFloat(style.transitionDuration);
  })()`;
  await tab.navigate(`${origin}/`);
  const full = await tab.text(motion);
  await tab.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  const less = await tab.text(motion);
  await tab.send("Emulation.setEmulatedMedia", { features: [] });
  report(
    full.endsWith(" 0.12") && less === "none 0",
    `transitions are off when less motion is asked for (${full}, then ${less})`,
  );

  // --- not found, inside the shell and out of it --------------------------------
  for (const [path, bars] of [
    [NO_CLIENT, 1],
    ["/nowhere", 0],
  ] as const) {
    await tab.navigate(`${origin}${path}`);
    const drawn = await waitFor(
      tab,
      `document.querySelector("main h1")?.textContent === "Page not found"`,
    );
    const counts = await tab.text(
      `document.querySelectorAll("main").length + " main, " + document.querySelectorAll("header").length + " bar"`,
    );
    report(
      drawn && counts === `1 main, ${String(bars)} bar`,
      `${path} isn't found, on a page with one main (${counts})`,
    );
  }

  // --- axe, contrast included --------------------------------------------------
  for (const path of ["/not-on-team", NO_CLIENT, "/nowhere"]) {
    await tab.navigate(`${origin}${path}`);
    const found = await axe();
    report(
      found.length === 0,
      `axe on ${path}: ${found.length === 0 ? "nothing wrong" : found.join("; ")}`,
    );
  }
  await tab.width(375);
  await tab.navigate(`${origin}/`);
  await tab.tabTo("summary");
  await tab.press("Enter");
  const open = await tab.evaluate(
    `document.querySelector("header details").open`,
  );
  const menuAxe = await axe();
  report(
    open === true && menuAxe.length === 0,
    `axe on the open Account menu: ${menuAxe.length === 0 ? "nothing wrong" : menuAxe.join("; ")}`,
  );

  // --- signing out by keyboard alone ---------------------------------------------
  for (const scripts of [true, false]) {
    await tab.send("Emulation.setScriptExecutionDisabled", { value: !scripts });
    for (const width of [1280, 375]) {
      await tab.width(width);
      await signInByKeyboard(tab, origin, user);
      const phone = width < 768;
      if (phone) {
        await tab.tabTo("summary");
        await tab.press("Enter");
      }
      const reached = await tab.tabTo(SIGN_OUT);
      const offered = await tab.evaluate(
        `[...document.querySelectorAll('${SIGN_OUT}')].filter((button) => button.checkVisibility()).length`,
      );
      const inMenu = await tab.evaluate(
        `document.activeElement.closest("details") !== null`,
      );
      const loaded = tab.nextLoad();
      await tab.press("Enter");
      await loaded;
      const landed = await tab.text("location.pathname + location.search");
      report(
        reached &&
          offered === 1 &&
          inMenu === phone &&
          landed === "/login?signed-out=1",
        `signs out by keyboard alone at ${String(width)}px${phone ? " through Account" : ""}, JavaScript ${scripts ? "on" : "off"} (${landed})`,
      );
    }
  }
  await tab.send("Emulation.setScriptExecutionDisabled", { value: false });
  await tab.width(1280);
  await signInByKeyboard(tab, origin, user);
}

/** The empty list, which is only there before the first client is added. */
async function checkEmptyList(
  tab: StudioTab,
  origin: string,
  axe: () => Promise<string[]>,
): Promise<void> {
  const wrong: string[] = [];
  for (const width of [1280, 375]) {
    await tab.width(width);
    await tab.navigate(`${origin}/clients`);
    const seen = await tab.text(
      `document.querySelector("main").innerText.replace(/\\s+/g, " ")`,
    );
    if (seen !== "Clients Add a client No clients yet.") wrong.push(seen);
    wrong.push(...(await axe()));
  }
  report(
    wrong.length === 0,
    `with no clients, the list says so and offers Add a client; axe: ${wrong.length === 0 ? "nothing wrong" : wrong.join("; ")}`,
  );
}

const NEXT_STEP = 'main a[aria-describedby="next-step"]';
const SAVE = 'main form button[value="save"]:not([tabindex])';
const CLIENT_PAGE = `/^\\/clients\\/[0-9a-f-]{36}$/.test(location.pathname)`;
/** The longest name the API takes, with nowhere to break. */
const LONG = "W".repeat(200);

/** Its links, but not an error summary's: they are lines of a list. */
const LINKS = 'main a:not([role="alert"] li a)';
/** Everything on a management page a finger presses or types in. */
const PRESSED = [
  LINKS,
  "main button:not([tabindex])",
  "main summary",
  "main select",
  "main textarea",
  "main input:not([type=hidden], [type=checkbox], [type=radio])",
  "main label:has(input)",
].join(", ");
/** The controls with one height on a desktop. */
const CONTROLS =
  "main button:not([tabindex]), main select, main input:not([type=hidden], [type=checkbox], [type=radio])";

/**
 * The management screens: the clients list, a client's page, and the intake,
 * by keyboard alone with JavaScript on and off, through every state.
 *
 * @returns the pages of a client with the longest names, for the reflow check.
 */
async function checkManagement({
  tab,
  stack,
  origin,
  token,
  axe,
}: {
  readonly tab: StudioTab;
  readonly stack: Stack;
  readonly origin: string;
  readonly token: string;
  readonly axe: () => Promise<string[]>;
}): Promise<{ readonly longPaths: readonly string[] }> {
  const api = async (path: string, body?: unknown): Promise<unknown> => {
    const response = await fetch(`${stack.base_url}/v1${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error(`${path}: ${String(response.status)}`);
    return response.json();
  };
  /** Waits for `expression` in a loaded page, through a page load or not. */
  const arrives = async (expression: string): Promise<boolean> => {
    for (let tries = 0; tries < 150; tries++) {
      const there = await tab
        .evaluate(`document.readyState === "complete" && (${expression})`)
        .catch(() => false);
      if (there === true) return true;
      await sleep(100);
    }
    return false;
  };

  /** What axe and a ruler find wrong with the page as it stands. */
  const faults: string[] = [];
  const looked: string[] = [];
  const look = async (state: string, width: number): Promise<void> => {
    looked.push(state);
    for (const [at, selector, least, most] of [
      [1280, CONTROLS, 32, 40],
      [1280, LINKS, 32, 9_999],
      [375, PRESSED, 44, 9_999],
    ] as const) {
      await tab.width(at);
      for (const wrong of await wrongHeights(tab, selector, least, most))
        faults.push(`${state} at ${String(at)}px: ${wrong}`);
    }
    const small = await tab.text(
      `[...document.querySelectorAll("main input:not([type=hidden]), main select, main textarea")].filter((field) => parseFloat(getComputedStyle(field).fontSize) < 16 && !/checkbox|radio/.test(field.type)).map((field) => field.name).join(" ")`,
    );
    if (small !== "") faults.push(`${state}: under 16px: ${small}`);
    for (const at of [375, 1280]) {
      await tab.width(at);
      for (const wrong of await axe())
        faults.push(`${state} at ${String(at)}px: ${wrong}`);
    }
    await tab.width(width);
  };

  for (const scripts of [true, false]) {
    const width = scripts ? 1280 : 375;
    const how = `by keyboard alone at ${String(width)}px, JavaScript ${scripts ? "on" : "off"}`;
    const steps: string[] = [];
    const must = (ok: boolean, step: string): void => {
      if (!ok) steps.push(step);
    };
    const seen = async (state: string): Promise<void> => {
      if (scripts) await look(state, width);
    };
    await tab.width(width);
    await tab.send("Emulation.setScriptExecutionDisabled", { value: !scripts });

    // --- add a client -------------------------------------------------------
    await tab.navigate(`${origin}/clients`);
    must(await tab.tabTo('main a[href="/clients/new"]'), "reach Add a client");
    await tab.press("Enter");
    must(
      await arrives(
        `location.pathname === "/clients/new" && document.getElementById("name") !== null`,
      ),
      "open the form",
    );
    await seen("new client");
    await tab.tabTo("#name");
    await tab.press("Enter");
    must(
      await arrives(
        `document.activeElement?.getAttribute("role") === "alert" && document.activeElement.querySelector('a[href="#name"]') !== null`,
      ),
      "refuse an empty client, with the focus on what to fix",
    );
    await seen("new client, refused");
    must(await tab.tabTo('a[href="#name"]'), "reach the error's link");
    await tab.press("Enter");
    must(
      await arrives(`document.activeElement?.id === "name"`),
      "follow the error to its field",
    );
    await tab.type("Juniper Row Bakery");
    must(await tab.tabTo("#business_kind"), "reach Kind of business");
    await tab.letter("f");
    must(
      await arrives(
        `document.getElementById("business_kind").value === "food"`,
      ),
      "choose a kind",
    );
    must(await tab.tabTo("main form button[type=submit]"), "reach Add client");
    await tab.press("Enter");
    must(await arrives(CLIENT_PAGE), "land on the client's page");
    const client = await tab.text("location.pathname");
    await seen("no intake");

    // --- change and save the intake ------------------------------------------
    if (scripts) {
      await tab.navigate(`${origin}${client}/intake`);
      await seen("intake view, nothing saved");
      await tab.navigate(`${origin}${client}`);
    }
    must(await tab.tabTo(NEXT_STEP), "reach the next step");
    await tab.press("Enter");
    must(
      await arrives(
        `location.pathname === "${client}/intake/edit" && document.getElementById("business-trade") !== null`,
      ),
      "open the intake from the next step",
    );
    await tab.tabTo("#business-trade");
    await tab.type("bakery");
    await tab.press("Enter");
    must(
      await arrives(
        `document.querySelector('[role="status"]')?.textContent.startsWith("Saved as version 1.") ?? false`,
      ),
      "save a draft with Enter",
    );
    await seen("intake form, saved draft");
    if (scripts) {
      await tab.navigate(`${origin}${client}/intake`);
      await seen("intake view, draft");
      await tab.navigate(`${origin}${client}`);
      await seen("draft");
      await tab.navigate(`${origin}${client}/intake/edit`);
    }
    await fillIntake(tab, { ...INTAKE, "contact.phone": "555-0199" });
    must(
      await tab.tabTo("#business-trade", 40),
      "reach the intake's second field",
    );
    must(await tab.tabTo(SAVE, 250), "reach the save bar");
    await tab.press("Enter");
    must(
      await arrives(
        `document.activeElement?.getAttribute("role") === "alert" && document.activeElement.querySelector('a[href="#contact-phone"]') !== null`,
      ),
      "refuse a wrong phone number, with the focus on what to fix",
    );
    await seen("intake form, refused");
    await tab.tabTo('a[href="#contact-phone"]');
    await tab.press("Enter");
    await arrives(`document.activeElement?.id === "contact-phone"`);
    await tab.evaluate(`document.activeElement.select()`);
    await tab.type("555 555 0199");
    must(await tab.tabTo(SAVE, 250), "reach the save bar again");
    await tab.press("Enter");
    must(
      await arrives(
        `document.querySelector('[role="status"]')?.textContent === "Saved as version 2. It has everything it needs."`,
      ),
      "save the intake",
    );
    const saved = await tab.text(`(() => {
      const line = document.querySelector('main [role="status"]');
      const dot = getComputedStyle(line, "::before").backgroundColor;
      return [getComputedStyle(line).backgroundColor, dot].join(" ");
    })()`);
    must(
      saved === "rgb(229, 241, 232) rgb(31, 107, 61)",
      `show the save in the success tint (${saved})`,
    );
    if (scripts) {
      await tab.navigate(`${origin}${client}/intake`);
      await seen("intake view, complete");
    }

    // --- add a site ------------------------------------------------------------
    await tab.navigate(`${origin}${client}`);
    await seen("complete, no site");
    await tab.tabTo(NEXT_STEP);
    await tab.press("Enter");
    must(
      await arrives(`document.activeElement?.id === "site-name"`),
      "go from Add a site to its field",
    );
    await tab.press("Enter");
    // With JavaScript off too: the form posts to the page's own address, so
    // no #site-name is left in it to win over autofocus.
    must(
      await arrives(
        `document.activeElement?.id === "site-name-error" && document.getElementById("site-name").getAttribute("aria-invalid") === "true" && document.getElementById("site-name").getAttribute("aria-describedby").endsWith("site-name-error")`,
      ),
      "refuse a site with no name, with the focus on what to fix",
    );
    await seen("a refused site name");
    must(await tab.tabTo("#site-name"), "go from the message to the field");
    await tab.type("Juniper Row");
    must(await tab.tabTo("main form button[type=submit]"), "reach Add site");
    await tab.press("Enter");
    must(
      await arrives(
        `/^\\/sites\\/[0-9a-f-]{36}$/.test(location.pathname) && document.querySelector("h1")?.textContent === "Juniper Row"`,
      ),
      "land on the new site",
    );
    await tab.navigate(`${origin}${client}`);
    must(
      (await tab.text(
        `document.querySelector('${NEXT_STEP}')?.textContent`,
      )) === "Open Juniper Row",
      "offer to open the site next",
    );
    await seen("complete, with a site");
    report(
      steps.length === 0,
      `${how}: adds a client, fixes and saves its intake, and adds a site${steps.length > 0 ? `; couldn't: ${steps.join(", ")}` : ""}`,
    );

    // --- someone else's save ------------------------------------------------------
    const stuck: string[] = [];
    await tab.navigate(`${origin}${client}/intake/edit`);
    await tab.tabTo("#business-trade");
    await tab.type(" and cafe");
    await saveElsewhere(stack, token, client.split("/").at(-1) ?? "");
    await tab.press("Enter");
    if (
      !(await arrives(
        `document.activeElement?.getAttribute("aria-labelledby") === "conflict-title"`,
      ))
    )
      stuck.push("no conflict");
    const panel = await tab.text(`(() => {
      const style = getComputedStyle(document.activeElement);
      return [style.backgroundColor, style.borderLeftWidth, style.borderLeftStyle, style.borderLeftColor].join(" ");
    })()`);
    if (panel !== "rgb(251, 240, 219) 4px solid rgb(138, 83, 0)")
      stuck.push(panel);
    await seen("intake conflict");
    if (
      !(await tab.tabTo(
        `[role="alert"] a[href="${client}/intake"][target="_blank"]`,
      ))
    )
      stuck.push("can't reach their version");
    if (!(await tab.tabTo('[role="alert"] button[value="overwrite"]')))
      stuck.push("can't reach saving over it");
    await tab.press("Enter");
    if (
      !(await arrives(
        `document.querySelector('[role="status"]')?.textContent.startsWith("Saved as version 4.") ?? false`,
      ))
    )
      stuck.push("not saved over");
    report(
      stuck.length === 0,
      `${how}: a stale intake save shows the warning panel, and both its actions work${stuck.length > 0 ? `: ${stuck.join("; ")}` : ""}`,
    );

    if (scripts) {
      await api(`${client}/archive`, {});
      for (const [state, path] of [
        ["archived", client],
        ["archived, intake view", `${client}/intake`],
        ["archived, intake form", `${client}/intake/edit`],
      ] as const) {
        await tab.navigate(`${origin}${path}`);
        await seen(state);
      }
    }
  }
  await tab.send("Emulation.setScriptExecutionDisabled", { value: false });

  // --- the longest names, on every page that shows them ----------------------------
  const rows = (await api("/clients")) as {
    items: { id: string; name: string }[];
  };
  const full = rows.items.find(({ name }) => name === "Juniper Row Bakery");
  const { current } = (await api(`/clients/${full?.id ?? ""}/intake`)) as {
    current: { intake: Record<string, unknown> };
  };
  const long = (await api("/clients", {
    name: LONG,
    business_kind: "home_services",
    contact_name: LONG,
    email: `${"w".repeat(60)}@${"w".repeat(60)}.example`,
    notes: LONG,
    status: "active",
  })) as { id: string };
  await api(`/clients/${long.id}/sites`, { name: LONG });
  await api(`/clients/${long.id}/intake/versions`, {
    base_version_id: null,
    intake: { ...current.intake, notes: LONG },
  });
  const longPath = `/clients/${long.id}`;
  await tab.navigate(`${origin}${longPath}`);
  const opens = await tab.text(
    `document.querySelector('${NEXT_STEP}')?.textContent`,
  );
  if (opens !== `Open ${LONG}`) faults.push(`the longest name: ${opens}`);
  await seenLong();

  report(
    faults.length === 0,
    `axe with contrast, 44px targets on a phone, 32 to 40px controls on a desktop and 16px fields, in ${String(looked.length)} states of the management screens (${looked.join("; ")})${faults.length > 0 ? `: ${faults.join(" | ")}` : ""}`,
  );

  // --- the table or the list, never both ------------------------------------------
  const shown: string[] = [];
  for (const width of [320, 767, 768, 1280]) {
    await tab.width(width);
    await tab.navigate(`${origin}/clients`);
    shown.push(
      `${String(width)}: ${await tab.text(
        `["main table", "main section > ul"].map((selector) => getComputedStyle(document.querySelector(selector)).display).join(" ")`,
      )}`,
    );
  }
  report(
    shown.join(", ") ===
      "320: none block, 767: none block, 768: table none, 1280: table none",
    `the clients are a list up to 767px and a table from 768px, the other one display: none (${shown.join(", ")})`,
  );
  return {
    longPaths: [longPath, `${longPath}/intake`, `${longPath}/intake/edit`],
  };

  async function seenLong(): Promise<void> {
    await look("the longest names", 1280);
    await tab.navigate(`${origin}/clients`);
    await look("the clients list", 1280);
  }
}

/** A running team app, its API, and a browser with nothing in it yet. */
interface Running {
  readonly tab: StudioTab;
  readonly stack: Stack;
  readonly proxy: ApiProxy;
  readonly origin: string;
  readonly stop: () => Promise<void>;
}

/** Starts the built team app against a new test API, with a new browser. */
async function start(chrome: string, debugPort: number): Promise<Running> {
  const { stack, child: api } = await startTestStack("ignore");
  let next: ChildProcess | undefined;
  let browser: Awaited<ReturnType<typeof launchChrome>> | undefined;
  let tab: StudioTab | undefined;
  let proxy: ApiProxy | undefined;
  const stop = async (): Promise<void> => {
    tab?.close();
    if (browser !== undefined) await closeChrome(browser);
    next?.kill("SIGTERM");
    await proxy?.close();
    api.stdin?.end();
  };
  try {
    proxy = await startApiProxy(stack.base_url);
    const port = await freePort();
    const origin = `http://127.0.0.1:${String(port)}`;
    const env = appEnvironment(stack, proxy.url, origin);
    next = spawn(NEXT, ["start", "-H", "127.0.0.1", "-p", String(port)], {
      cwd: APP_DIR,
      env: env as NodeJS.ProcessEnv,
      stdio: "ignore",
    });
    await waitUntilUp(`${origin}/robots.txt`);
    browser = await launchChrome(chrome, debugPort, {
      profilePrefix: "taban-studio-",
    });
    tab = await StudioTab.open(debugPort);
    await tab.send("Log.enable");
    await tab.send("Runtime.enable");
    // Headless Chrome only sends key presses to a page it treats as focused.
    await tab.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await tab.send("Page.bringToFront");
    return { tab, stack, proxy, origin, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

/** The team app's settings: the test stack's, and nothing of the shell's. */
function appEnvironment(
  stack: Pick<Stack, "supabase_url" | "publishable_key">,
  apiUrl: string,
  origin: string,
): Record<string, string | undefined> {
  return {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([name]) => name !== "NODE_ENV"),
    ),
    SUPABASE_URL: stack.supabase_url,
    SUPABASE_PUBLISHABLE_KEY: stack.publishable_key,
    TABAN_API_URL: apiUrl,
    STUDIO_ORIGIN: origin,
    NEXT_TELEMETRY_DISABLED: "1",
  };
}

async function main(argv: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      chrome: { type: "string" },
      audit: { type: "boolean", default: false },
      keyboard: { type: "boolean", default: false },
      pictures: { type: "string" },
    },
  });
  const chrome = findChrome(values.chrome);
  if (chrome === undefined) {
    console.error(
      "check-browser: Chrome was not found. Pass --chrome <path>; nothing is installed here.",
    );
    return 2;
  }
  const require = createRequire(import.meta.url);
  const axeSource = await readFile(
    require.resolve("axe-core/axe.min.js"),
    "utf8",
  );
  console.log("check-browser: building the team app…");
  // The app reads its settings when it runs: these only have to be well formed.
  await run(
    ["build"],
    appEnvironment(
      { supabase_url: "http://127.0.0.1:1", publishable_key: "for-the-build" },
      "http://127.0.0.1:1",
      "http://127.0.0.1:1",
    ),
  );
  const { pictures, audit, keyboard } = values;
  const all = pictures === undefined && !audit && !keyboard;
  if (pictures !== undefined) {
    await withAudit(chrome, DEBUG_PORTS.audit, (app) =>
      takePictures(app, pictures, report),
    );
  }
  if (all) await checkFlows(chrome, axeSource);
  // Side by side: each has its own API, database and browser.
  await Promise.all([
    all || audit
      ? withAudit(chrome, DEBUG_PORTS.audit, (app) =>
          checkAudit(app, axeSource, report),
        )
      : undefined,
    all || keyboard
      ? withAudit(chrome, DEBUG_PORTS.keyboard, (app) =>
          checkKeyboard(app, report),
        )
      : undefined,
  ]);

  const failed = results.filter((result) => !result.ok).length;
  console.log(
    `check-browser: ${String(results.length - failed)} of ${String(results.length)} checks passed.`,
  );
  return failed === 0 ? 0 : 1;
}

/** Runs the audit's checks on a team app of their own, with nothing in it. */
async function withAudit(
  chrome: string,
  debugPort: number,
  checks: (audit: Audit) => Promise<void>,
): Promise<void> {
  const { tab, stack, proxy, origin, stop } = await start(chrome, debugPort);
  try {
    const token = await apiToken(stack, stack.users.member);
    await checks({
      tab,
      stack,
      proxy,
      origin,
      api: async <T>(path: string, body?: unknown): Promise<T> => {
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
        return (await response.json()) as T;
      },
      fake: (path, body) => fake(stack, path, body),
    });
  } catch (error) {
    report(
      false,
      `the audit stopped early: ${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    await stop();
  }
}

/** Every workflow, and each kind of page as it goes. */
async function checkFlows(chrome: string, axeSource: string): Promise<void> {
  const { tab, stack, proxy, origin, stop } = await start(
    chrome,
    DEBUG_PORTS.flows,
  );
  try {
    try {
      const consoleErrors: string[] = [];
      tab.on("Log.entryAdded", (params, sessionId) => {
        const entry = params?.entry as
          { level?: string; text?: string; url?: string } | undefined;
        // The preview frame's own refusals (blocked popups, its policy) are
        // the sandbox doing its job, and checked in check-preview.ts.
        const framed =
          sessionId !== undefined || (entry?.url ?? "").includes("/api/sites/");
        if (entry?.level === "error" && !framed)
          consoleErrors.push(entry.text ?? "");
      });
      tab.on("Runtime.consoleAPICalled", (params) => {
        if (params?.type === "error")
          consoleErrors.push(JSON.stringify(params.args));
      });

      await tab.width(1280);
      await tab.navigate(`${origin}/`);
      const landed = await tab.text("location.pathname + location.search");
      report(
        landed === "/login?next=%2F",
        `signed out, / lands on the login page (${landed})`,
      );

      await signInByKeyboard(tab, origin, {
        ...stack.users.member,
        password: "not-the-password",
      });
      const alert = await tab.text(
        `document.querySelector('[role="alert"]')?.textContent ?? ""`,
      );
      const focused = await tab.evaluate(
        `document.activeElement?.getAttribute("role") === "alert"`,
      );
      report(
        alert.includes("don't match") && focused === true,
        `a wrong password is announced, with focus on the message ("${alert}")`,
      );

      const login = await axeViolations(tab, axeSource);
      report(
        login.length === 0,
        `axe on the login page: ${login.length === 0 ? "nothing wrong" : login.join("; ")}`,
      );

      const byKeyboard = await signInByKeyboard(
        tab,
        origin,
        stack.users.member,
      );
      const home = await tab.text("document.body.innerText");
      const at = await tab.text("location.pathname");
      report(
        byKeyboard &&
          at === "/" &&
          home.includes(stack.users.member.email) &&
          home.includes("Member"),
        `signing in by keyboard alone reaches the home page with the email and role (${at})`,
      );

      const homeAxe = await axeViolations(tab, axeSource);
      report(
        homeAxe.length === 0,
        `axe on the home page: ${homeAxe.length === 0 ? "nothing wrong" : homeAxe.join("; ")}`,
      );

      const shellTab = tab;
      await checkShell(tab, origin, stack.users.member, () =>
        axeViolations(shellTab, axeSource),
      );
      await checkEmptyList(tab, origin, () =>
        axeViolations(shellTab, axeSource),
      );

      await tab.width(375);
      await tab.navigate(`${origin}/clients/new`);
      await fillClientForm(tab, { ...NEW_CLIENT, email: "rowan at fernbrook" });
      const announced = await waitFor(
        tab,
        `document.activeElement?.getAttribute("role") === "alert"`,
      );
      const kept = await tab.text(`document.getElementById("name").value`);
      report(
        announced && kept === NEW_CLIENT.name,
        `a refused client form keeps what was typed and moves focus to its errors (${kept})`,
      );
      const refusedAxe = await axeViolations(tab, axeSource);
      report(
        refusedAxe.length === 0,
        `axe on a refused form: ${refusedAxe.length === 0 ? "nothing wrong" : refusedAxe.join("; ")}`,
      );

      await fillClientForm(tab, { ...NEW_CLIENT, email: "" });
      const added = await waitFor(
        tab,
        `/^\\/clients\\/[0-9a-f-]{36}$/.test(location.pathname)`,
      );
      const clientPath = await tab.text("location.pathname");
      const shown = await tab.text("document.body.innerText");
      report(
        added && shown.includes("+15555550123"),
        `a client is added with JavaScript on, and its page shows the saved phone (${clientPath})`,
      );

      await tab.send("Emulation.setScriptExecutionDisabled", { value: true });
      await tab.navigate(`${origin}/clients/new`);
      const plainLoaded = tab.nextLoad();
      await fillClientForm(tab, { ...NEW_CLIENT, name: "Dogwood Detailing" });
      await plainLoaded;
      const plainPath = await tab.text("location.pathname");
      const plainShown = await tab.text("document.body.innerText");
      await tab.send("Emulation.setScriptExecutionDisabled", { value: false });
      report(
        /^\/clients\/[0-9a-f-]{36}$/.test(plainPath) &&
          plainShown.includes("Dogwood Detailing"),
        `a client is added with JavaScript off (${plainPath})`,
      );

      for (const path of ["/clients", "/clients/new", clientPath]) {
        await tab.navigate(`${origin}${path}`);
        const found = await axeViolations(tab, axeSource);
        report(
          found.length === 0,
          `axe on ${path}: ${found.length === 0 ? "nothing wrong" : found.join("; ")}`,
        );
      }

      const editPath = `${clientPath}/intake/edit`;
      const viewPath = `${clientPath}/intake`;
      await tab.width(375);
      await tab.navigate(`${origin}${editPath}`);
      await fillIntake(tab, INTAKE);
      await press(tab, "save");
      const savedOne = await waitFor(
        tab,
        `document.querySelector('[role="status"]')?.textContent.includes("Saved as version 1.") ?? false`,
      );
      const phone = await tab.text(
        `document.getElementById("contact-phone").value`,
      );
      report(
        savedOne && phone === "+15555550199",
        `a full intake is saved on a phone-sized window with JavaScript on, and shows the saved phone (${phone})`,
      );
      for (const path of [editPath, viewPath]) {
        await tab.navigate(`${origin}${path}`);
        const found = await axeViolations(tab, axeSource);
        report(
          found.length === 0,
          `axe on ${path}: ${found.length === 0 ? "nothing wrong" : found.join("; ")}`,
        );
      }
      const view = await tab.text("document.body.innerText");
      report(
        ["Complete", "+15555550199", "No website", "Not known yet"].every(
          (text) => view.includes(text),
        ),
        "the intake's view shows known, not known and not applicable facts apart",
      );

      const clientId = clientPath.split("/").at(-1) ?? "";
      const token = await apiToken(stack, stack.users.member);
      await tab.send("Emulation.setScriptExecutionDisabled", { value: true });
      await tab.navigate(`${origin}${editPath}`);
      await fillIntake(tab, { "business.trade": "roof and gutter care" });
      const elsewhere = await saveElsewhere(stack, token, clientId);
      const refusedLoad = tab.nextLoad();
      await press(tab, "save");
      await refusedLoad;
      const banner = await tab.text("document.body.innerText");
      const keptTrade = await tab.text(
        `document.getElementById("business-trade").value`,
      );
      const mineLoad = tab.nextLoad();
      await press(tab, "overwrite");
      await mineLoad;
      const after = await tab.text("document.body.innerText");
      await tab.send("Emulation.setScriptExecutionDisabled", { value: false });
      report(
        elsewhere === 201 &&
          banner.includes("Someone else saved this intake") &&
          keptTrade === "roof and gutter care",
        `with JavaScript off, a stale intake save is refused and keeps what was typed (${keptTrade})`,
      );
      report(
        after.includes("Saved as version 3."),
        "with JavaScript off, the refused intake is saved as the newest version when asked",
      );

      const { sitePath } = await checkPreview({
        tab,
        stack,
        origin,
        token,
        report,
      });
      await tab.navigate(`${origin}${sitePath}`);
      const siteAxe = await axeViolations(tab, axeSource, false);
      report(
        siteAxe.length === 0,
        `axe on a site's page with its preview: ${siteAxe.length === 0 ? "nothing wrong" : siteAxe.join("; ")}`,
      );

      const editorTab = tab;
      const { editPaths } = await checkEditor({
        tab: editorTab,
        stack,
        origin,
        token,
        report,
        axe: () => axeViolations(editorTab, axeSource, false),
      });
      const { structurePaths } = await checkStructure({
        tab: editorTab,
        stack,
        origin,
        token,
        report,
        axe: () => axeViolations(editorTab, axeSource, false),
      });

      await checkDropdowns({
        tab: editorTab,
        stack,
        origin,
        token,
        report,
      });

      await checkOutage({
        tab: editorTab,
        stack,
        proxy,
        origin,
        token,
        report,
        axe: () => axeViolations(editorTab, axeSource, false),
      });

      const { longPaths } = await checkManagement({
        tab: editorTab,
        stack,
        origin,
        token,
        axe: () => axeViolations(editorTab, axeSource),
      });

      const wide: string[] = [];
      for (const path of [
        ...longPaths,
        ...editPaths,
        ...structurePaths,
        ...[375, 768, 1280].map(
          (width) => `${sitePath}?width=${String(width)}`,
        ),
        "/",
        "/login",
        "/login?error=credentials",
        "/not-on-team",
        NO_CLIENT,
        "/nowhere",
        "/clients",
        "/clients/new",
        clientPath,
        editPath,
        viewPath,
      ]) {
        for (const width of WIDTHS) {
          await tab.width(width);
          await tab.navigate(`${origin}${path}`);
          const fits = await tab.evaluate(
            "document.fonts.ready.then(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)",
          );
          if (fits !== true) wide.push(`${path} at ${String(width)}px`);
        }
      }
      for (const width of [320, 375]) {
        await tab.width(width);
        await tab.navigate(`${origin}/`);
        const fits = await tab.evaluate(`(() => {
          document.querySelector("header details").open = true;
          const panel = document.querySelector("header details > div").getBoundingClientRect();
          const page = document.documentElement;
          return panel.width > 0 && panel.left >= 0 && panel.right <= page.clientWidth && page.scrollWidth <= page.clientWidth;
        })()`);
        if (fits !== true)
          wide.push(`the open Account menu at ${String(width)}px`);
      }
      await tab.width(1280);
      report(
        wide.length === 0,
        `no sideways scroll from 320 to 1280px${wide.length ? `: ${wide.join(", ")}` : ""}`,
      );

      await tab.navigate(`${origin}/`);
      const signOutLoaded = tab.nextLoad();
      await tab.evaluate(
        `document.querySelector('form[action="/auth/sign-out"] button').click()`,
      );
      await signOutLoaded;
      const afterSignOut = await tab.text(
        "location.pathname + location.search",
      );
      const history = await tab.send("Page.getNavigationHistory");
      // Page.getNavigationHistory answers with the history itself as `result`.
      const entries = history.result as unknown as {
        currentIndex: number;
        entries: { id: number }[];
      };
      const previous = entries.entries[entries.currentIndex - 1];
      if (previous !== undefined) {
        const backLoaded = tab.nextLoad();
        await tab.send("Page.navigateToHistoryEntry", { entryId: previous.id });
        await backLoaded;
        await sleep(500);
      }
      const backAt = await tab.text("location.pathname");
      const backBody = await tab.text("document.body.innerText");
      report(
        afterSignOut === "/login?signed-out=1" &&
          previous !== undefined &&
          !backBody.includes(stack.users.member.email),
        `after signing out, the back button shows nothing protected (now at ${backAt})`,
      );

      await fake(stack, "token-lifetime", { seconds: 1 });
      await signInByKeyboard(tab, origin, stack.users.member);
      await sleep(1_200);
      await fake(stack, "revoke", { email: stack.users.member.email });
      await tab.navigate(`${origin}/`);
      const ended = await tab.text("location.pathname + location.search");
      const note = await tab.text(
        `document.querySelector('[role="alert"]')?.textContent ?? ""`,
      );
      await fake(stack, "token-lifetime", { seconds: 3600 });
      report(
        ended.startsWith("/login?ended=1") &&
          note.includes("Your session ended"),
        `a session Supabase revoked ends at the login page with its note (${ended})`,
      );

      const offsite = tab
        .takeRequests()
        .filter(
          (url) =>
            !url.startsWith(origin) && !/^(data|about|blob|chrome):/.test(url),
        );
      report(
        offsite.length === 0,
        `every request went to the app itself${offsite.length ? `: ${offsite.join(", ")}` : ""}`,
      );
      const csp = consoleErrors.filter((text) =>
        /Content Security Policy|Refused to/i.test(text),
      );
      report(
        csp.length === 0,
        `no content security policy violation${csp.length ? `: ${csp.join(" | ")}` : ""}`,
      );
    } catch (error) {
      report(
        false,
        `stopped early: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  } finally {
    await stop();
  }
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
