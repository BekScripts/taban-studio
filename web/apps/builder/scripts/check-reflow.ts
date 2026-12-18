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
 * the sticky header and the action bar. And at every width it measures, no
 * opening period ("5:00 PM – 10:00 PM") breaks onto a second line or runs
 * past the edge of the box its list sits in (a card, a footer column).
 * `make check-reflow` builds the fixture sites and the catalog and runs it;
 * run it after any change to a section.
 *
 *   node scripts/check-reflow.ts [--root <folder of built sites>] \
 *     [--site <one built site>]... [--widths 320,375,414,768,1024] \
 *     [--workers <how many browsers>] [--chrome <path to Chrome>]
 *
 * Each folder inside `--root`, and each `--site` folder (the catalog), is
 * one built site, served once from its own local address, because pages use
 * addresses from the site's root. Pages are shared out among several
 * headless browsers that run side by side, each with one tab that is always
 * in front (a tab behind another would stop drawing frames); the results
 * are printed in the same order whatever finishes first. This needs a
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
import { availableParallelism, tmpdir } from "node:os";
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
/** The first browser's DevTools port; each further browser takes the next. */
const DEBUG_PORT = 9347;
/** Browsers run side by side by default: most of the machine, at most six. */
const DEFAULT_WORKERS = Math.max(1, Math.min(6, availableParallelism() - 2));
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
    periods: number;
    periodsWrapped: number;
    periodsOut: number;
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
        periods: [...document.querySelectorAll("[data-period]")].filter((period) => period.getClientRects().length > 0).length,
        periodsWrapped: [...document.querySelectorAll("[data-period]")].filter((period) => {
          const range = document.createRange();
          range.selectNodeContents(period);
          const lines = new Set([...range.getClientRects()].filter((box) => box.width > 0).map((box) => Math.round(box.top)));
          return lines.size > 1;
        }).length,
        periodsOut: [...document.querySelectorAll("[data-period]")].filter((period) => {
          const box = period.closest("dl")?.parentElement;
          if (!box || period.getClientRects().length === 0) return false;
          const edges = box.getBoundingClientRect();
          const style = getComputedStyle(box);
          const left = edges.left + parseFloat(style.paddingLeft) - 0.5;
          const right = edges.right - parseFloat(style.paddingRight) + 0.5;
          const range = document.createRange();
          range.selectNodeContents(period);
          return [...range.getClientRects()].some((text) => text.left < left || text.right > right);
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
      periods: number;
      periodsWrapped: number;
      periodsOut: number;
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

/** What one page's measurements found, added up over every page. */
interface Tally {
  measured: number;
  wide: number;
  long: number;
  covered: number;
  barsChecked: number;
  cut: number;
  coversChecked: number;
  pricesOff: number;
  pricesChecked: number;
  periodsWrapped: number;
  periodsOut: number;
  periodsChecked: number;
}

function emptyTally(): Tally {
  return {
    measured: 0,
    wide: 0,
    long: 0,
    covered: 0,
    barsChecked: 0,
    cut: 0,
    coversChecked: 0,
    pricesOff: 0,
    pricesChecked: 0,
    periodsWrapped: 0,
    periodsOut: 0,
    periodsChecked: 0,
  };
}

/** One page to check: which site, its local address, and its path. */
interface Job {
  readonly site: string;
  readonly origin: string;
  readonly page: string;
}

/**
 * Every measurement for one page, in one tab: the widths, the action bar
 * at phone widths, the prices, the opening periods at every width, the
 * headline's lines and a cover hero's first screens. Returns the page's
 * line for the report and what it found.
 */
async function checkPage(
  tab: Tab,
  { site, origin, page }: Job,
  widths: readonly number[],
): Promise<{ line: string; tally: Tally }> {
  const tally = emptyTally();
  const url = `${origin}${page}`;
  const cells: string[] = [];
  const bars: string[] = [];
  const periods = (
    found: { periods: number; periodsWrapped: number; periodsOut: number },
    width: number,
  ): void => {
    tally.periodsChecked += found.periods;
    tally.periodsWrapped += found.periodsWrapped;
    tally.periodsOut += found.periodsOut;
    if (found.periodsWrapped > 0) {
      cells.push(
        `${String(found.periodsWrapped)} OPENING PERIODS WRAP at ${String(width)}px`,
      );
    }
    if (found.periodsOut > 0) {
      cells.push(
        `${String(found.periodsOut)} OPENING PERIODS OUT OF THEIR BOX at ${String(width)}px`,
      );
    }
  };
  const byWidth = new Map<number, Awaited<ReturnType<Tab["measure"]>>>();
  for (const width of widths) {
    const pageMeasure = await tab.measure(url, width);
    byWidth.set(width, pageMeasure);
    const { scrollWidth, clientWidth } = pageMeasure;
    if (BAR_WIDTHS.includes(width) && pageMeasure.prices > 0) {
      tally.pricesChecked += pageMeasure.prices;
      tally.pricesOff += pageMeasure.pricesOff;
      if (pageMeasure.pricesOff > 0) {
        cells.push(
          `${String(pageMeasure.pricesOff)} PRICES OFF SCREEN at ${String(width)}px`,
        );
      }
    }
    periods(pageMeasure, width);
    tally.measured += 1;
    const fits = scrollWidth <= clientWidth;
    if (!fits) tally.wide += 1;
    cells.push(`${String(scrollWidth)}${fits ? "" : " TOO WIDE"}`);
    if (BAR_WIDTHS.includes(width)) {
      const bar = await tab.measureBar();
      if (bar !== null) {
        tally.barsChecked += 1;
        const clear = bar.textBottom <= bar.barTop;
        if (!clear) tally.covered += 1;
        bars.push(
          `${String(bar.textBottom)} / ${String(bar.barTop)}${clear ? "" : " COVERED"}`,
        );
      }
    }
  }
  for (const [width, limit] of HEADLINE_LIMITS) {
    // A width already measured above gave its headline lines then, on the
    // same screen: the same measurement, so it is not loaded twice.
    let found = byWidth.get(width);
    if (found === undefined) {
      found = await tab.measure(url, width);
      periods(found, width);
    }
    const fits = found.headlineLines <= limit;
    if (!fits) tally.long += 1;
    cells.push(
      `${String(found.headlineLines)}${fits ? "" : " TOO MANY LINES"}`,
    );
  }
  const covers: string[] = [];
  for (const [width, height] of FIRST_SCREENS) {
    const first = await tab.measureFirstScreen(url, width, height);
    if (first !== null) {
      tally.coversChecked += 1;
      if (!first.fits) tally.cut += 1;
      covers.push(
        `cover text ends at ${String(first.lowest)} of ${String(first.limit)} on ${String(width)}x${String(height)}${first.fits ? "" : " CUT OFF"}`,
      );
    }
  }
  return {
    line: `${site}, ${page}, ${[...cells, ...bars, ...covers].join(", ")}`,
    tally,
  };
}

/** A headless browser with its own profile, and its one tab. */
interface Browser {
  readonly process: ReturnType<typeof spawn>;
  readonly profile: string;
  tab?: Tab;
}

async function launch(chrome: string, port: number): Promise<Browser> {
  const profile = await mkdtemp(join(tmpdir(), "solise-reflow-"));
  const browser: Browser = {
    process: spawn(
      chrome,
      [
        "--headless=new",
        `--remote-debugging-port=${String(port)}`,
        `--user-data-dir=${profile}`,
        "--hide-scrollbars",
        "about:blank",
      ],
      { stdio: "ignore" },
    ),
    profile,
  };
  browser.tab = await Tab.open(port);
  return browser;
}

async function main(argv: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      root: { type: "string" },
      site: { type: "string", multiple: true },
      widths: { type: "string" },
      workers: { type: "string" },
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
  const workers = values.workers ? Number(values.workers) : DEFAULT_WORKERS;
  if (!Number.isInteger(workers) || workers < 1) {
    console.error("check-reflow: --workers must be a whole number from 1.");
    return 2;
  }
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

  const started = performance.now();
  const servers: Server[] = [];
  const browsers: Browser[] = [];
  const total = emptyTally();
  try {
    // One server per site, for the whole run.
    const jobs: Job[] = [];
    for (const folder of sites) {
      const server = await serve(folder);
      servers.push(server);
      const { port } = server.address() as AddressInfo;
      for (const page of await pagesOf(folder)) {
        jobs.push({
          site: basename(folder),
          origin: `http://127.0.0.1:${String(port)}`,
          page,
        });
      }
    }
    const count = Math.min(workers, jobs.length);
    browsers.push(
      ...(await Promise.all(
        Array.from({ length: count }, (_, index) =>
          launch(chrome, DEBUG_PORT + index),
        ),
      )),
    );
    const results: { line: string; tally: Tally }[] = [];
    let next = 0;
    await Promise.all(
      browsers.map(async ({ tab }) => {
        if (tab === undefined) return;
        for (;;) {
          const index = next;
          next += 1;
          const job = jobs[index];
          if (job === undefined) return;
          results[index] = await checkPage(tab, job, widths);
        }
      }),
    );
    console.log(
      `site, page, ${widths.map((w) => `${String(w)}px`).join(", ")}, ${HEADLINE_LIMITS.map(([w]) => `h1 lines at ${String(w)}px`).join(", ")}, footer text bottom / action bar top at ${BAR_WIDTHS.map((w) => `${String(w)}px`).join(", ")}`,
    );
    for (const { line, tally } of results) {
      console.log(line);
      for (const key of Object.keys(total) as (keyof Tally)[]) {
        total[key] += tally[key];
      }
    }
    console.log(
      `check-reflow: ${String(jobs.length)} pages of ${String(sites.length)} sites in ${String(count)} browsers, ${((performance.now() - started) / 1000).toFixed(1)}s.`,
    );
  } finally {
    for (const browser of browsers) {
      browser.tab?.close();
      browser.process.kill("SIGTERM");
    }
    for (const server of servers) server.close();
    await sleep(300);
    for (const browser of browsers) {
      await rm(browser.profile, { recursive: true, force: true });
    }
  }

  const {
    measured,
    wide,
    long,
    covered,
    barsChecked,
    cut,
    coversChecked,
    pricesOff,
    pricesChecked,
    periodsWrapped,
    periodsOut,
    periodsChecked,
  } = total;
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
  if (periodsWrapped > 0) {
    console.error(
      `check-reflow: ${String(periodsWrapped)} of ${String(periodsChecked)} opening periods break onto a second line.`,
    );
  }
  if (periodsOut > 0) {
    console.error(
      `check-reflow: ${String(periodsOut)} of ${String(periodsChecked)} opening periods run past the edge of their box.`,
    );
  }
  if (periodsWrapped === 0 && periodsOut === 0 && periodsChecked > 0) {
    console.log(
      `check-reflow: no opening period wraps or leaves its box: ${String(periodsChecked)} periods checked at every width measured.`,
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
  return long > 0 ||
    covered > 0 ||
    cut > 0 ||
    pricesOff > 0 ||
    periodsWrapped > 0 ||
    periodsOut > 0
    ? 1
    : 0;
}

process.exitCode = await main(process.argv.slice(2));
