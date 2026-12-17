/**
 * The reflow check: opens every page of every built site in headless Chrome
 * at phone widths and fails if any page is wider than the screen, which
 * means it scrolls sideways. It also counts the lines of every page's main
 * heading: at most four on a 375px phone and three on a 1280px desktop. And
 * on phone widths, with each page scrolled to its very bottom, it checks
 * that the footer's last line of text ends above the action bar, which is
 * fixed over the bottom of the screen, and that every price on a price list
 * ends inside the screen, however long its item's name. And for a cover hero it checks that
 * the heading, the line under it and the button are all on the first screen
 * of a small phone (375 by 667) and a small laptop (1280 by 720), clear of
 * the sticky header and the action bar.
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
/** The widths at which the action bar shows and must not cover the footer. */
const BAR_WIDTHS = [320, 375, 414];
/** The screens a cover hero's text must fit on without scrolling. */
const FIRST_SCREENS: readonly (readonly [number, number])[] = [
  [375, 667],
  [1280, 720],
];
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
    prices: number;
    pricesOff: number;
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
        prices: document.querySelectorAll("[data-price]").length,
        pricesOff: [...document.querySelectorAll("[data-price]")].filter((price) => {
          const box = price.getBoundingClientRect();
          return box.left < 0 || box.right > document.documentElement.clientWidth;
        }).length,
      }))`,
      awaitPromise: true,
      returnByValue: true,
    });
    return JSON.parse(String(reply.result?.result?.value)) as {
      scrollWidth: number;
      clientWidth: number;
      headlineLines: number;
      prices: number;
      pricesOff: number;
    };
  }

  /**
   * On the page now loaded, scrolled to its very bottom: where the footer's
   * last text ends and where the action bar begins, in pixels from the top
   * of the screen. Null when the page has no action bar on show.
   */
  async measureBar(): Promise<{ textBottom: number; barTop: number } | null> {
    const reply = await this.send("Runtime.evaluate", {
      expression: `(async () => {
        const bar = document.querySelector("[data-action-bar]");
        const footer = document.querySelector("footer");
        if (!bar || !footer || getComputedStyle(bar).display === "none") return "null";
        scrollTo(0, document.documentElement.scrollHeight);
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        let textBottom = 0;
        const walker = document.createTreeWalker(footer, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (bar.contains(node) || !node.textContent.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          for (const rect of range.getClientRects()) {
            if (rect.width > 0 && rect.height > 0) textBottom = Math.max(textBottom, rect.bottom);
          }
        }
        return JSON.stringify({ textBottom: Math.round(textBottom * 10) / 10, barTop: Math.round(bar.getBoundingClientRect().top * 10) / 10 });
      })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    return JSON.parse(String(reply.result?.result?.value)) as {
      textBottom: number;
      barTop: number;
    } | null;
  }

  /**
   * On a screen of this size, before any scrolling: whether a cover hero's
   * heading, subheading and button are all fully on show, below a sticky
   * header and above the action bar. Null when the page does not open with
   * a cover hero (a catalog page that shows one further down does not count).
   */
  async measureFirstScreen(
    url: string,
    width: number,
    height: number,
  ): Promise<{ fits: boolean; lowest: number; limit: number } | null> {
    await this.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 768,
    });
    const loaded = new Promise<void>((done) => {
      this.#onLoad = done;
    });
    await this.send("Page.navigate", { url });
    await loaded;
    const reply = await this.send("Runtime.evaluate", {
      expression: `document.fonts.ready.then(() => {
        const cover = document.querySelector("main > section:first-child [data-hero-cover], body > section:first-child [data-hero-cover]");
        if (!cover) return "null";
        const shown = (element) => element && getComputedStyle(element).display !== "none";
        const header = document.querySelector("header");
        const bar = document.querySelector("[data-action-bar]");
        const top = header && getComputedStyle(header).position === "sticky" ? header.getBoundingClientRect().bottom : 0;
        const limit = shown(bar) ? bar.getBoundingClientRect().top : innerHeight;
        const parts = [...cover.querySelectorAll("h1, p, a")].map((part) => part.getBoundingClientRect());
        const lowest = Math.max(...parts.map((part) => part.bottom));
        const highest = Math.min(...parts.map((part) => part.top));
        return JSON.stringify({ fits: parts.length >= 2 && highest >= top && lowest <= limit, lowest: Math.round(lowest), limit: Math.round(limit) });
      })`,
      awaitPromise: true,
      returnByValue: true,
    });
    return JSON.parse(String(reply.result?.result?.value)) as {
      fits: boolean;
      lowest: number;
      limit: number;
    } | null;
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
  let covered = 0;
  let barsChecked = 0;
  let cut = 0;
  let pricesOff = 0;
  let pricesChecked = 0;
  let coversChecked = 0;
  try {
    const tab = await Tab.open(DEBUG_PORT);
    console.log(
      `site, page, ${widths.map((w) => `${String(w)}px`).join(", ")}, ${HEADLINE_LIMITS.map(([w]) => `h1 lines at ${String(w)}px`).join(", ")}, footer text bottom / action bar top at ${BAR_WIDTHS.map((w) => `${String(w)}px`).join(", ")}`,
    );
    for (const folder of sites) {
      const site = basename(folder);
      const server = await serve(folder);
      const { port } = server.address() as AddressInfo;
      for (const page of await pagesOf(folder)) {
        const cells: string[] = [];
        const bars: string[] = [];
        for (const width of widths) {
          const pageMeasure = await tab.measure(
            `http://127.0.0.1:${String(port)}${page}`,
            width,
          );
          const { scrollWidth, clientWidth } = pageMeasure;
          if (BAR_WIDTHS.includes(width) && pageMeasure.prices > 0) {
            pricesChecked += pageMeasure.prices;
            pricesOff += pageMeasure.pricesOff;
            if (pageMeasure.pricesOff > 0) {
              cells.push(
                `${String(pageMeasure.pricesOff)} PRICES OFF SCREEN at ${String(width)}px`,
              );
            }
          }
          measured += 1;
          const fits = scrollWidth <= clientWidth;
          if (!fits) wide += 1;
          cells.push(`${String(scrollWidth)}${fits ? "" : " TOO WIDE"}`);
          if (BAR_WIDTHS.includes(width)) {
            const bar = await tab.measureBar();
            if (bar !== null) {
              barsChecked += 1;
              const clear = bar.textBottom <= bar.barTop;
              if (!clear) covered += 1;
              bars.push(
                `${String(bar.textBottom)} / ${String(bar.barTop)}${clear ? "" : " COVERED"}`,
              );
            }
          }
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
        const covers: string[] = [];
        for (const [width, height] of FIRST_SCREENS) {
          const first = await tab.measureFirstScreen(
            `http://127.0.0.1:${String(port)}${page}`,
            width,
            height,
          );
          if (first !== null) {
            coversChecked += 1;
            if (!first.fits) cut += 1;
            covers.push(
              `cover text ends at ${String(first.lowest)} of ${String(first.limit)} on ${String(width)}x${String(height)}${first.fits ? "" : " CUT OFF"}`,
            );
          }
        }
        console.log(
          `${site}, ${page}, ${[...cells, ...bars, ...covers].join(", ")}`,
        );
      }
      server.close();
    }
    tab.close();
  } finally {
    browser.kill("SIGTERM");
    await sleep(300);
    await rm(profile, { recursive: true, force: true });
  }

  if (covered > 0) {
    console.error(
      `check-reflow: on ${String(covered)} of ${String(barsChecked)} phone screens the action bar covers the footer's last line.`,
    );
  } else if (barsChecked > 0) {
    console.log(
      `check-reflow: the footer's last line is clear of the action bar on all ${String(barsChecked)} phone screens with one.`,
    );
  }
  if (pricesOff > 0) {
    console.error(
      `check-reflow: ${String(pricesOff)} of ${String(pricesChecked)} prices run off a phone screen.`,
    );
  } else if (pricesChecked > 0) {
    console.log(
      `check-reflow: every price is on screen: ${String(pricesChecked)} prices checked at 320, 375 and 414px.`,
    );
  }
  if (cut > 0) {
    console.error(
      `check-reflow: on ${String(cut)} of ${String(coversChecked)} first screens a cover hero's text or button is cut off.`,
    );
  } else if (coversChecked > 0) {
    console.log(
      `check-reflow: every cover hero's heading, subheading and button fit on all ${String(coversChecked)} first screens checked.`,
    );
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
  return long > 0 || covered > 0 || cut > 0 || pricesOff > 0 ? 1 : 0;
}

process.exitCode = await main(process.argv.slice(2));
