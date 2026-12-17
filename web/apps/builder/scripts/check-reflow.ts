/**
 * The reflow check: opens every page of every built site in headless Chrome
 * at phone widths and fails if any page is wider than the screen, which
 * means it scrolls sideways. It also counts the lines of every page's main
 * heading: at most four on a 375px phone and three on a 1280px desktop.
 * `make check-reflow` builds the fixture sites and the catalog and runs it;
 * run it after any change to a section.
 *
 *   node scripts/check-reflow.ts [--root <folder of built sites>] \
 *     [--site <one built site>]... [--widths 320,375,414,768,1024] \
 *     [--chrome <path to Chrome>]
 *
 * Each folder inside `--root`, and each `--site` folder (the catalog), is
 * one built site, served from its own local address, because pages use
 * addresses from the site's root. This needs a
 * layout engine, which the test suite (jsdom) does not have, so it is a
 * command and not a test. It drives the Chrome already on the machine over
 * the DevTools protocol; nothing is installed.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { basename, extname, join, normalize, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

const CHROME_CANDIDATES = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];
const DEFAULT_WIDTHS = [320, 375, 414, 768, 1024];
/** The most lines a page's main heading may take, by screen width. */
const HEADLINE_LIMITS: readonly (readonly [number, number])[] = [
  [375, 4],
  [1280, 3],
];
const DEBUG_PORT = 9347;
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
};

/** Serves one built site's folder on a free local port. */
async function serve(folder: string): Promise<Server> {
  const root = resolve(folder);
  const server = createServer((request, response) => {
    const path = decodeURIComponent((request.url ?? "/").split("?")[0] ?? "/");
    let file = normalize(join(root, path));
    if (file.endsWith(sep)) file = join(file, "index.html");
    if (file !== root && !file.startsWith(root + sep)) {
      response.writeHead(403).end();
      return;
    }
    readFile(file).then(
      (bytes) => {
        response.writeHead(200, {
          "content-type":
            CONTENT_TYPES[extname(file)] ?? "application/octet-stream",
        });
        response.end(bytes);
      },
      () => {
        response.writeHead(404).end();
      },
    );
  });
  await new Promise<void>((done) => {
    server.listen(0, "127.0.0.1", done);
  });
  return server;
}

/** Every page of a built site, as an address path: "/", "/contact/". */
async function pagesOf(folder: string, prefix = "/"): Promise<string[]> {
  const pages: string[] = [];
  const entries = await readdir(folder, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (entry.isDirectory()) {
      pages.push(
        ...(await pagesOf(join(folder, entry.name), `${prefix}${entry.name}/`)),
      );
    } else if (entry.name === "index.html") {
      pages.unshift(prefix);
    }
  }
  return pages;
}

interface Reply {
  readonly id?: number;
  readonly method?: string;
  readonly result?: { readonly result?: { readonly value?: unknown } };
  readonly error?: { readonly message: string };
}

/** A minimal DevTools protocol session with one browser tab. */
class Tab {
  readonly #socket: WebSocket;
  #next = 0;
  readonly #waiting = new Map<number, (reply: Reply) => void>();
  #onLoad: (() => void) | null = null;

  private constructor(socket: WebSocket) {
    this.#socket = socket;
    socket.addEventListener("message", (event) => {
      const reply = JSON.parse(String(event.data)) as Reply;
      if (reply.id !== undefined) {
        this.#waiting.get(reply.id)?.(reply);
        this.#waiting.delete(reply.id);
      } else if (reply.method === "Page.loadEventFired") {
        this.#onLoad?.();
      }
    });
  }

  static async open(port: number): Promise<Tab> {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      await sleep(200);
      try {
        const response = await fetch(`http://127.0.0.1:${String(port)}/json`);
        const targets = (await response.json()) as {
          type: string;
          webSocketDebuggerUrl: string;
        }[];
        const target = targets.find(({ type }) => type === "page");
        if (target !== undefined) {
          const socket = new WebSocket(target.webSocketDebuggerUrl);
          await new Promise((done) => {
            socket.addEventListener("open", done, { once: true });
          });
          const tab = new Tab(socket);
          await tab.send("Page.enable");
          return tab;
        }
      } catch {
        // Chrome is still starting.
      }
    }
    throw new Error("Chrome did not start.");
  }

  send(method: string, params: object = {}): Promise<Reply> {
    this.#next += 1;
    const id = this.#next;
    this.#socket.send(JSON.stringify({ id, method, params }));
    return new Promise((done, fail) => {
      this.#waiting.set(id, (reply) => {
        if (reply.error) fail(new Error(reply.error.message));
        else done(reply);
      });
    });
  }

  /**
   * A page's scroll width and screen width, and the most lines any of its
   * `h1`s takes, at a screen this wide, once its fonts have loaded.
   */
  async measure(
    url: string,
    width: number,
  ): Promise<{
    scrollWidth: number;
    clientWidth: number;
    headlineLines: number;
  }> {
    await this.send("Emulation.setDeviceMetricsOverride", {
      width,
      height: 800,
      deviceScaleFactor: 1,
      mobile: true,
    });
    const loaded = new Promise<void>((done) => {
      this.#onLoad = done;
    });
    await this.send("Page.navigate", { url });
    await loaded;
    await sleep(100);
    const reply = await this.send("Runtime.evaluate", {
      expression: `document.fonts.ready.then(() => JSON.stringify({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        headlineLines: Math.max(0, ...[...document.querySelectorAll("h1")].map((heading) =>
          Math.round(heading.getBoundingClientRect().height / parseFloat(getComputedStyle(heading).lineHeight)))),
      }))`,
      awaitPromise: true,
      returnByValue: true,
    });
    return JSON.parse(String(reply.result?.result?.value)) as {
      scrollWidth: number;
      clientWidth: number;
      headlineLines: number;
    };
  }

  close(): void {
    this.#socket.close();
  }
}

async function main(argv: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      root: { type: "string" },
      site: { type: "string", multiple: true },
      widths: { type: "string" },
      chrome: { type: "string" },
    },
  });
  if (!values.root && !values.site?.length) {
    console.error(
      "check-reflow: --root <folder of built sites> or --site <built site> is needed. `make check-reflow` passes build/fixtures and build/catalog.",
    );
    return 2;
  }
  const widths = values.widths
    ? values.widths.split(",").map(Number)
    : DEFAULT_WIDTHS;
  const chrome =
    values.chrome ?? CHROME_CANDIDATES.find((path) => existsSync(path));
  if (chrome === undefined || !existsSync(chrome)) {
    console.error(
      "check-reflow: Chrome was not found. Pass --chrome <path>; nothing is installed here.",
    );
    return 2;
  }
  const { root } = values;
  const sites = [
    ...(root === undefined
      ? []
      : (await readdir(root, { withFileTypes: true }))
          .filter((entry) => entry.isDirectory())
          .map((entry) => join(root, entry.name))
          .sort()),
    ...(values.site ?? []),
  ];
  if (sites.length === 0) {
    console.error("check-reflow: no built sites to check.");
    return 2;
  }

  const profile = await mkdtemp(join(tmpdir(), "solise-reflow-"));
  const browser = spawn(
    chrome,
    [
      "--headless=new",
      `--remote-debugging-port=${String(DEBUG_PORT)}`,
      `--user-data-dir=${profile}`,
      "--hide-scrollbars",
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  let wide = 0;
  let measured = 0;
  let long = 0;
  try {
    const tab = await Tab.open(DEBUG_PORT);
    console.log(
      `site, page, ${widths.map((w) => `${String(w)}px`).join(", ")}, ${HEADLINE_LIMITS.map(([w]) => `h1 lines at ${String(w)}px`).join(", ")}`,
    );
    for (const folder of sites) {
      const site = basename(folder);
      const server = await serve(folder);
      const { port } = server.address() as AddressInfo;
      for (const page of await pagesOf(folder)) {
        const cells: string[] = [];
        for (const width of widths) {
          const { scrollWidth, clientWidth } = await tab.measure(
            `http://127.0.0.1:${String(port)}${page}`,
            width,
          );
          measured += 1;
          const fits = scrollWidth <= clientWidth;
          if (!fits) wide += 1;
          cells.push(`${String(scrollWidth)}${fits ? "" : " TOO WIDE"}`);
        }
        for (const [width, limit] of HEADLINE_LIMITS) {
          const { headlineLines } = await tab.measure(
            `http://127.0.0.1:${String(port)}${page}`,
            width,
          );
          const fits = headlineLines <= limit;
          if (!fits) long += 1;
          cells.push(
            `${String(headlineLines)}${fits ? "" : " TOO MANY LINES"}`,
          );
        }
        console.log(`${site}, ${page}, ${cells.join(", ")}`);
      }
      server.close();
    }
    tab.close();
  } finally {
    browser.kill("SIGTERM");
    await sleep(300);
    await rm(profile, { recursive: true, force: true });
  }

  if (long > 0) {
    console.error(
      `check-reflow: ${String(long)} main headings take too many lines (at most ${HEADLINE_LIMITS.map(([w, l]) => `${String(l)} at ${String(w)}px`).join(", ")}).`,
    );
  }
  if (wide > 0) {
    console.error(
      `check-reflow: ${String(wide)} of ${String(measured)} measurements are wider than the screen. Those pages scroll sideways.`,
    );
    return 1;
  }
  console.log(
    `check-reflow: all ${String(measured)} measurements fit: no page scrolls sideways.`,
  );
  return long > 0 ? 1 : 0;
}

process.exitCode = await main(process.argv.slice(2));
