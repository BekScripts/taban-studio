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
 * - no page scrolls sideways at 320, 375, 768, 1024 or 1280px;
 * - a session Supabase has revoked ends at the login page with its note;
 * - after signing out, the back button shows nothing protected;
 * - every request the browser made went to the app itself, and the console
 *   reported no content security policy violation.
 *
 * It needs Chrome and the Python environment, so it is a command, not part
 * of `make check`, like `make check-reflow`. It prints one line per check
 * and exits 1 if any failed.
 *
 * Usage:
 *   node scripts/check-browser.ts [--chrome <path to Chrome>]
 */
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import {
  Tab,
  closeChrome,
  findChrome,
  launchChrome,
} from "@solise/headless-chrome";

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = join(APP_DIR, "../../..");
const NEXT = join(APP_DIR, "node_modules/.bin/next");
const DEBUG_PORT = 9447;
const WIDTHS = [320, 375, 768, 1024, 1280];

interface User {
  readonly email: string;
  readonly password: string;
}

interface Stack {
  readonly base_url: string;
  readonly supabase_url: string;
  readonly publishable_key: string;
  readonly users: Readonly<Record<"member" | "stranger", User>>;
}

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

function startStack(): Promise<{
  readonly stack: Stack;
  readonly child: ChildProcess;
}> {
  const child = spawn("uv", ["run", "--quiet", "scripts/serve_test_api.py"], {
    cwd: ROOT,
    stdio: ["pipe", "pipe", "ignore"],
  });
  return new Promise((resolve, reject) => {
    createInterface({ input: child.stdout }).once("line", (line) => {
      resolve({ stack: JSON.parse(line) as Stack, child });
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      reject(
        new Error(
          `The test API stopped (${String(code)}) before it was ready.`,
        ),
      );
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

/** A tab that can wait for navigations it didn't start itself, such as a form submit. */
class StudioTab extends Tab {
  /** The next load event, or an error after 15 seconds, so a failed step can't hang the run. */
  nextLoad(): Promise<void> {
    let stop: () => void = () => undefined;
    const loaded = new Promise<void>((resolve) => {
      stop = this.on("Page.loadEventFired", () => {
        stop();
        resolve();
      });
    });
    const timeout = sleep(15_000).then(() => {
      stop();
      throw new Error("the page did not load within 15 seconds");
    });
    return Promise.race([loaded, timeout]);
  }

  async press(key: "Tab" | "Enter"): Promise<void> {
    const code = key === "Tab" ? 9 : 13;
    const text = key === "Enter" ? "\r" : "";
    await this.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key,
      code: key,
      windowsVirtualKeyCode: code,
      text,
    });
    await this.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key,
      code: key,
      windowsVirtualKeyCode: code,
    });
  }

  async type(text: string): Promise<void> {
    await this.send("Input.insertText", { text });
  }

  /** Tabs until the element matching `selector` has focus, by keyboard alone. */
  async tabTo(selector: string): Promise<boolean> {
    for (let presses = 0; presses < 20; presses++) {
      await this.press("Tab");
      const focused = await this.evaluate(
        `document.activeElement?.matches(${JSON.stringify(selector)}) ?? false`,
      );
      if (focused === true) return true;
    }
    return false;
  }

  async text(expression: string): Promise<string> {
    return String(await this.evaluate(expression));
  }

  async width(width: number): Promise<void> {
    await this.send("Emulation.setDeviceMetricsOverride", {
      width,
      height: 800,
      deviceScaleFactor: 1,
      mobile: width < 768,
    });
  }
}

async function axeViolations(
  tab: StudioTab,
  source: string,
): Promise<string[]> {
  await tab.evaluate(source);
  const found = await tab.evaluate(
    `axe.run(document).then((r) => r.violations.map((v) => v.id + ": " + v.help))`,
  );
  return Array.isArray(found) ? found.map(String) : ["axe did not run"];
}

async function signInByKeyboard(
  tab: StudioTab,
  origin: string,
  user: User,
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

async function main(argv: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: { chrome: { type: "string" } },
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

  const { stack, child: api } = await startStack();
  const port = await freePort();
  const origin = `http://127.0.0.1:${String(port)}`;
  const env: Record<string, string | undefined> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([name]) => name !== "NODE_ENV"),
    ),
    SUPABASE_URL: stack.supabase_url,
    SUPABASE_PUBLISHABLE_KEY: stack.publishable_key,
    SOLISE_API_URL: stack.base_url,
    STUDIO_ORIGIN: origin,
    NEXT_TELEMETRY_DISABLED: "1",
  };
  let next: ChildProcess | undefined;
  let browser: Awaited<ReturnType<typeof launchChrome>> | undefined;
  let tab: StudioTab | undefined;
  try {
    console.log("check-browser: building the team app…");
    await run(["build"], env);
    next = spawn(NEXT, ["start", "-H", "127.0.0.1", "-p", String(port)], {
      cwd: APP_DIR,
      env: env as NodeJS.ProcessEnv,
      stdio: "ignore",
    });
    await waitUntilUp(`${origin}/robots.txt`);
    browser = await launchChrome(chrome, DEBUG_PORT, {
      profilePrefix: "solise-studio-",
    });
    tab = await StudioTab.open(DEBUG_PORT);
    await tab.send("Log.enable");
    await tab.send("Runtime.enable");
    // Headless Chrome only sends key presses to a page it treats as focused.
    await tab.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await tab.send("Page.bringToFront");
    try {
      const consoleErrors: string[] = [];
      tab.on("Log.entryAdded", (params) => {
        const entry = params?.entry as
          { level?: string; text?: string } | undefined;
        if (entry?.level === "error") consoleErrors.push(entry.text ?? "");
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

      const wide: string[] = [];
      for (const path of ["/", "/login", "/not-on-team"]) {
        for (const width of WIDTHS) {
          await tab.width(width);
          await tab.navigate(`${origin}${path}`);
          const fits = await tab.evaluate(
            "document.fonts.ready.then(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)",
          );
          if (fits !== true) wide.push(`${path} at ${String(width)}px`);
        }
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
    tab?.close();
    if (browser !== undefined) await closeChrome(browser);
    next?.kill("SIGTERM");
    api.stdin?.end();
  }

  const failed = results.filter((result) => !result.ok).length;
  console.log(
    `check-browser: ${String(results.length - failed)} of ${String(results.length)} checks passed.`,
  );
  return failed === 0 ? 0 : 1;
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
