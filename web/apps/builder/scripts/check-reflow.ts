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
/** The widths a page with motion is scrolled through at. */
const MOTION_WIDTHS = [375, 1280];
/** The width the reduced-motion and no-support passes use. */
const STILL_WIDTH = 375;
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
  ".vtt": "text/vtt; charset=utf-8",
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
  readonly params?: {
    readonly request?: { readonly url?: string };
    readonly type?: string;
  };
  readonly result?: { readonly result?: { readonly value?: unknown } };
  readonly error?: { readonly message: string };
}

/** What one load of a page at one width measures. */
interface PageMeasure {
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly headlineLines: number;
  readonly prices: number;
  readonly pricesOff: number;
  readonly periods: number;
  readonly periodsWrapped: number;
  readonly periodsOut: number;
  /** Whether anything on the page carries a motion class. */
  readonly moving: boolean;
  /** Whether the page carries the hero video script (ADR 0015). */
  readonly heroVideo: boolean;
  /** How many booking frames the page has (ADR 0016). */
  readonly bookingFrames: number;
}

/** The booking frame before and after a tap on its button. */
interface BookingMeasure {
  /** Whether the panel's button was found, tap-sized, in the frame. */
  readonly found: boolean;
  /** Requests to the booking page's host before the tap. */
  readonly before: number;
  /** Whether the frame asked for the booking page after the tap. */
  readonly loadedAfter: boolean;
  /** Whether the new-tab link stayed on the page. */
  readonly fallback: boolean;
}

/** What scrolling a page with motion through, top to bottom, found. */
interface MotionMeasure {
  /** Elements with an animation. */
  readonly targets: number;
  /** Animations running on time rather than scroll, at load. */
  readonly atLoad: number;
  /** Elements inside another element with the same animation. */
  readonly nested: number;
  /** Animated elements in the page's first section or the shell. */
  readonly firstOrShell: number;
  /** Times an element shown enough to be finished was checked. */
  readonly checked: number;
  /** Of those, how many were still faded or out of place. */
  readonly unfinished: number;
  /** A few of the unfinished, described, to find them by. */
  readonly examples: readonly string[];
}

/** A page with motion when motion cannot run: reduced, or not supported. */
interface StillMeasure {
  /** Animations found at any scroll position. */
  readonly animations: number;
  /** Elements faded, moved or scaled at any scroll position. */
  readonly moved: number;
  /** For "no support": how many @supports conditions were made false. */
  readonly rewritten: number;
  /** The hero's background video: whether it stayed hidden, unplayed. */
  readonly heroStill: boolean;
  /** A few of the moved elements, described. */
  readonly examples: readonly string[];
}

/** The hero video script's pause and play button, by keyboard. */
interface HeroVideoMeasure {
  readonly playing: boolean;
  readonly buttonShown: boolean;
  readonly pausedByEnter: boolean;
  readonly labelAfterPause: string;
  readonly outlineShown: boolean;
  readonly playingBySpace: boolean;
}

/** A minimal DevTools protocol session with one browser tab. */
class Tab {
  readonly #socket: WebSocket;
  #next = 0;
  readonly #waiting = new Map<number, (reply: Reply) => void>();
  #onLoad: (() => void) | null = null;
  /** Every address the page asked for since the last `takeRequests`. */
  #requests: string[] = [];

  private constructor(socket: WebSocket) {
    this.#socket = socket;
    socket.addEventListener("message", (event) => {
      const reply = JSON.parse(String(event.data)) as Reply;
      if (reply.id !== undefined) {
        this.#waiting.get(reply.id)?.(reply);
        this.#waiting.delete(reply.id);
      } else if (reply.method === "Page.loadEventFired") {
        this.#onLoad?.();
      } else if (reply.method === "Network.requestWillBeSent") {
        const url = reply.params?.request?.url;
        if (url !== undefined) this.#requests.push(url);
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
          await tab.send("Network.enable");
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
  async measure(url: string, width: number): Promise<PageMeasure> {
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
        moving: document.querySelector(".motion-subtle, .motion-lively, .motion-parallax") !== null,
        heroVideo: document.querySelector("script[data-hero-video]") !== null,
        bookingFrames: document.querySelectorAll("iframe[data-booking-frame]").length,
      }))`,
      awaitPromise: true,
      returnByValue: true,
    });
    return JSON.parse(String(reply.result?.result?.value)) as PageMeasure;
  }

  /** Leaves the page now loaded for an empty one, and waits for it. */
  async blank(): Promise<void> {
    const loaded = new Promise<void>((done) => {
      this.#onLoad = done;
    });
    await this.send("Page.navigate", { url: "about:blank" });
    await loaded;
    await sleep(50);
  }

  /** Every address requested since the last call, and forgets them. */
  takeRequests(): string[] {
    const requests = this.#requests;
    this.#requests = [];
    return requests;
  }

  /** Loads a page at a screen this size, optionally asking for reduced motion. */
  async #load(
    url: string,
    width: number,
    height: number,
    reduced = false,
  ): Promise<void> {
    await this.send("Emulation.setEmulatedMedia", {
      features: [
        {
          name: "prefers-reduced-motion",
          value: reduced ? "reduce" : "no-preference",
        },
      ],
    });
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
  }

  async #evaluate<T>(expression: string): Promise<T> {
    const reply = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    return JSON.parse(String(reply.result?.result?.value)) as T;
  }

  /**
   * Scrolls a page with motion from top to bottom, a third of a screen at a
   * time. At load nothing may be running on a clock (only on scroll); no
   * animated element may sit inside another, in the first section or in
   * the shell; and at every stop each animated element that is shown
   * enough to be finished (wholly on screen, or its first 5rem when it is
   * taller) must be fully visible and in place. On a phone, "on screen"
   * stops at the action bar: the page's scroll padding, which view
   * timelines measure from too. A lively hero's drifting
   * picture is moved on purpose, so only its opacity is checked.
   */
  async measureMotion(url: string, width: number): Promise<MotionMeasure> {
    await this.#load(url, width, 800);
    return this.#evaluate<MotionMeasure>(`(async () => {
      const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      await document.fonts.ready;
      await frame();
      const scrollDriven = (animation) => animation.timeline instanceof ScrollTimeline || animation.timeline instanceof ViewTimeline;
      const atLoad = document.getAnimations().filter((animation) => !scrollDriven(animation)).length;
      const names = new Map();
      for (const animation of document.getAnimations()) {
        const target = animation.effect?.target;
        if (!target) continue;
        if (!names.has(target)) names.set(target, new Set());
        names.get(target).add(animation.animationName);
      }
      const targets = new Set(names.keys());
      // The same effect twice, on an element and inside it, would stack.
      const nested = [...targets].filter((target) => {
        for (let parent = target.parentElement; parent; parent = parent.parentElement) {
          if (targets.has(parent) && [...names.get(target)].some((name) => names.get(parent).has(name))) return true;
        }
        return false;
      }).length;
      const first = document.querySelector("main > section");
      const firstOrShell = [...targets].filter((target) =>
        !target.classList.contains("motion-parallax") &&
        ((first && first.contains(target)) || target.closest("header, footer, [data-action-bar]"))).length;
      const finishBy = parseFloat(getComputedStyle(document.documentElement).fontSize) * 5;
      const offset = (value) => value === "none" ? 0 : Math.max(...value.split(" ").map((part) => Math.abs(parseFloat(part) || 0)));
      let checked = 0;
      let unfinished = 0;
      const examples = [];
      // On a phone the action bar covers the foot of the screen, and the
      // page's scroll padding says so: what is behind it is not yet shown.
      // View timelines measure from the same line.
      const shownTo = () => innerHeight - (parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) || 0);
      const end = document.documentElement.scrollHeight - innerHeight;
      for (let y = 0; ; y = Math.min(end, y + Math.round(innerHeight / 3))) {
        scrollTo(0, y);
        await frame();
        const bottom = shownTo();
        for (const target of targets) {
          const box = target.getBoundingClientRect();
          if (box.height === 0 || box.bottom <= 0 || box.top >= bottom) continue;
          if (bottom - box.top < Math.min(box.height, finishBy) + 1) continue;
          checked += 1;
          const style = getComputedStyle(target);
          const drifts = target.classList.contains("motion-parallax");
          const moved = drifts ? 0 : Math.max(offset(style.translate), style.transform === "none" ? 0 : Math.max(Math.abs(new DOMMatrixReadOnly(style.transform).m41), Math.abs(new DOMMatrixReadOnly(style.transform).m42)));
          if (parseFloat(style.opacity) < 0.99 || moved >= 0.5) {
            unfinished += 1;
            if (examples.length < 3) examples.push(target.tagName + "." + [...target.classList].slice(0, 3).join(".") + " top " + Math.round(box.top) + " h " + Math.round(box.height) + " of " + innerHeight + " opacity " + style.opacity + " translate " + style.translate);
          }
        }
        if (y >= end) break;
      }
      scrollTo(0, 0);
      return JSON.stringify({ targets: targets.size, atLoad, nested, firstOrShell, checked, unfinished, examples });
    })()`);
  }

  /**
   * A page with motion, scrolled through when motion cannot run: with the
   * visitor asking for reduced motion, or, for `unsupported`, with the
   * page's own `@supports` conditions for scroll timelines made false, as
   * a browser without them reads it. Nothing may animate, and no element
   * may be faded, moved or scaled. A hero's background video must stay
   * hidden and unplayed when motion is reduced.
   */
  async measureStill(
    url: string,
    width: number,
    how: "reduced" | "unsupported",
  ): Promise<StillMeasure> {
    await this.#load(url, width, 800, how === "reduced");
    await sleep(300);
    return this.#evaluate<StillMeasure>(
      `(async () => {
      const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      let rewritten = 0;
      if (${JSON.stringify(how)} === "unsupported") {
        for (const style of document.querySelectorAll("style")) {
          const before = style.textContent;
          const after = before.replace(/@supports \\(animation-timeline:(view|scroll)\\(\\)\\)/g, () => {
            rewritten += 1;
            return "@supports (animation-timeline:no-such-timeline())";
          });
          if (after !== before) style.textContent = after;
        }
        if (CSS.supports("animation-timeline: no-such-timeline()")) rewritten = -1;
      }
      await document.fonts.ready;
      await frame();
      let animations = 0;
      let moved = 0;
      const examples = [];
      const end = document.documentElement.scrollHeight - innerHeight;
      for (let y = 0; ; y = Math.min(end, y + Math.round(innerHeight / 3))) {
        scrollTo(0, y);
        await frame();
        animations = Math.max(animations, document.getAnimations().length);
        for (const element of document.body.querySelectorAll("*")) {
          const style = getComputedStyle(element);
          // An element with no box of its own (a track) has no style to check.
          if (style.opacity === "") continue;
          if (parseFloat(style.opacity) < 1 || style.translate !== "none" || style.scale !== "none") {
            moved += 1;
            if (examples.length < 3) examples.push(element.tagName + "." + [...element.classList].slice(0, 4).join(".") + " opacity " + style.opacity + " translate " + style.translate + " scale " + style.scale);
          }
        }
        if (y >= end) break;
      }
      const video = document.querySelector("[data-hero-video]");
      const toggle = document.querySelector("[data-video-toggle]");
      const heroStill = !video || (getComputedStyle(video).display === "none" && video.played.length === 0 && toggle.hidden);
      return JSON.stringify({ animations, moved, rewritten, heroStill, examples });
    })()`,
    ).finally(() => this.send("Emulation.setEmulatedMedia", { features: [] }));
  }

  /**
   * The hero video script on a phone (375 by 667): after load the video
   * plays and the button shows, tap-sized, on the first screen and clear
   * of the action bar; Enter on the focused button
   * pauses it and relabels it, with its focus outline drawn; Space plays it
   * again.
   */
  /**
   * The booking embed on a phone: the frame is scrolled into view and left a
   * moment, and nothing may be asked of the booking page's host; then its
   * button, inside the frame, is tapped, and the frame must ask for the
   * booking page. The new-tab link must be there throughout.
   */
  async measureBookingTap(url: string): Promise<BookingMeasure> {
    await this.#load(url, 375, 800);
    interface Panel {
      x: number;
      y: number;
      href: string;
      tapSized: boolean;
      fallback: boolean;
    }
    const panel = await this.#evaluate<Panel | null>(`(async () => {
      const frame = document.querySelector("iframe[data-booking-frame]");
      if (!frame) return "null";
      frame.scrollIntoView({ block: "center" });
      await new Promise((done) => setTimeout(done, 800));
      const button = frame.contentDocument?.querySelector("a");
      if (!button) return "null";
      const outer = frame.getBoundingClientRect();
      const inner = button.getBoundingClientRect();
      const fallback = [...document.querySelectorAll("a")].some((link) =>
        link.textContent.includes("Open booking in a new tab") && link.href === button.href);
      return JSON.stringify({
        x: outer.left + frame.clientLeft + inner.left + inner.width / 2,
        y: outer.top + frame.clientTop + inner.top + inner.height / 2,
        href: button.href,
        tapSized: inner.width >= 44 && inner.height >= 44,
        fallback,
      });
    })()`);
    if (panel === null) {
      return { found: false, before: 0, loadedAfter: false, fallback: false };
    }
    const host = new URL(panel.href).host;
    const before = this.takeRequests().filter(
      (address) => address.startsWith("http") && new URL(address).host === host,
    ).length;
    for (const type of ["mousePressed", "mouseReleased"]) {
      await this.send("Input.dispatchMouseEvent", {
        type,
        x: panel.x,
        y: panel.y,
        button: "left",
        clickCount: 1,
      });
    }
    let loadedAfter = false;
    for (let attempt = 0; attempt < 30 && !loadedAfter; attempt += 1) {
      await sleep(100);
      const frameLeft = await this.#evaluate<boolean>(
        `JSON.stringify((() => { try { return document.querySelector("iframe[data-booking-frame]").contentDocument?.URL !== "about:srcdoc"; } catch { return true; } })())`,
      );
      const asked = this.#requests.some((address) =>
        address.startsWith(panel.href),
      );
      loadedAfter = frameLeft || asked;
    }
    // What the frame asks for after the tap was asked for by the visitor.
    this.takeRequests();
    return {
      found: panel.tapSized,
      before,
      loadedAfter,
      fallback: panel.fallback,
    };
  }

  async measureHeroVideo(url: string): Promise<HeroVideoMeasure | null> {
    await this.#load(url, 375, 667);
    const state = `(() => {
      const video = document.querySelector("[data-hero-video]");
      const toggle = document.querySelector("[data-video-toggle]");
      if (!video || !toggle) return "null";
      const box = toggle.getBoundingClientRect();
      const bar = document.querySelector("[data-action-bar]");
      const limit = bar && getComputedStyle(bar).display !== "none" ? bar.getBoundingClientRect().top : innerHeight;
      return JSON.stringify({
        playing: !video.paused && !video.hidden,
        buttonShown: !toggle.hidden && box.width >= 44 && box.height >= 44 && box.top >= 0 && box.bottom <= limit,
        label: toggle.getAttribute("aria-label"),
        outline: getComputedStyle(toggle).outlineStyle !== "none" && parseFloat(getComputedStyle(toggle).outlineWidth) >= 2,
      });
    })()`;
    interface State {
      playing: boolean;
      buttonShown: boolean;
      label: string;
      outline: boolean;
    }
    let started: State | null = null;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      started = await this.#evaluate<State | null>(state);
      if (started === null || started.playing) break;
      await sleep(100);
    }
    if (started === null) return null;
    await this.#evaluate<null>(
      `(document.querySelector("[data-video-toggle]").focus(), "null")`,
    );
    const press = async (key: string, code: string, keyCode: number) => {
      for (const type of ["keyDown", "keyUp"]) {
        await this.send("Input.dispatchKeyEvent", {
          type,
          key,
          code,
          windowsVirtualKeyCode: keyCode,
          ...(type === "keyDown" && key === "Enter" && { text: "\r" }),
          ...(type === "keyDown" && key === " " && { text: " " }),
        });
      }
      await sleep(200);
    };
    await press("Enter", "Enter", 13);
    const paused = await this.#evaluate<State>(state);
    await press(" ", "Space", 32);
    const resumed = await this.#evaluate<State>(state);
    return {
      playing: started.playing,
      buttonShown: started.buttonShown,
      pausedByEnter: !paused.playing,
      labelAfterPause: paused.label,
      outlineShown: paused.outline,
      playingBySpace: resumed.playing,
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
  offsite: number;
  motionPages: number;
  motionTargets: number;
  motionChecked: number;
  motionUnfinished: number;
  motionAtLoad: number;
  motionNested: number;
  motionFirstOrShell: number;
  stillPages: number;
  reducedMoving: number;
  reducedVideo: number;
  unsupportedMoving: number;
  unsupportedNotFaked: number;
  heroChecked: number;
  heroFailed: number;
  bookingChecked: number;
  bookingFailed: number;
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
    offsite: 0,
    motionPages: 0,
    motionTargets: 0,
    motionChecked: 0,
    motionUnfinished: 0,
    motionAtLoad: 0,
    motionNested: 0,
    motionFirstOrShell: 0,
    stillPages: 0,
    reducedMoving: 0,
    reducedVideo: 0,
    unsupportedMoving: 0,
    unsupportedNotFaked: 0,
    heroChecked: 0,
    heroFailed: 0,
    bookingChecked: 0,
    bookingFailed: 0,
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
  // Anything left over from the page before (a lazy frame that started
  // loading as the tab moved on) is not this page's: start from a blank tab.
  await tab.blank();
  tab.takeRequests();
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
  // Motion, reduced motion, no support and the hero video script, on the
  // pages that have them; and every request, on every page.
  const sample = [...byWidth.values()][0];
  // Before any tap, a page asks no other host for anything (ADR 0016).
  const offsite = (requests: readonly string[]): string[] =>
    requests.filter(
      (address) =>
        !address.startsWith(`${origin}/`) &&
        !/^(data|blob|about):/.test(address),
    );
  const outside = offsite(tab.takeRequests());
  const motion: string[] = [];
  if (sample?.moving === true) {
    tally.motionPages += 1;
    for (const width of MOTION_WIDTHS) {
      const found = await tab.measureMotion(url, width);
      tally.motionTargets += found.targets;
      tally.motionChecked += found.checked;
      tally.motionUnfinished += found.unfinished;
      tally.motionAtLoad += found.atLoad;
      tally.motionNested += found.nested;
      tally.motionFirstOrShell += found.firstOrShell;
      const faults = [
        found.unfinished > 0 ? `${String(found.unfinished)} UNFINISHED` : "",
        found.atLoad > 0 ? `${String(found.atLoad)} RUNNING AT LOAD` : "",
        found.nested > 0 ? `${String(found.nested)} NESTED` : "",
        found.firstOrShell > 0
          ? `${String(found.firstOrShell)} IN THE FIRST SECTION OR SHELL`
          : "",
      ].filter(Boolean);
      motion.push(
        `motion at ${String(width)}px: ${String(found.targets)} moving, ${String(found.checked)} checked${faults.length > 0 ? ` ${faults.join(" ")} [${found.examples.join("; ")}]` : ""}`,
      );
    }
  }
  if (sample?.moving === true || sample?.heroVideo === true) {
    tally.stillPages += 1;
    // Requests so far belong to the passes before, where the video may play.
    outside.push(...offsite(tab.takeRequests()));
    const reduced = await tab.measureStill(url, STILL_WIDTH, "reduced");
    const requests = tab.takeRequests();
    outside.push(...offsite(requests));
    const videoLoaded = requests.some((address) =>
      /\.(mp4|webm|mov|m4v)(\?|$)/.test(address),
    );
    tally.reducedMoving += reduced.animations + reduced.moved;
    if (!reduced.heroStill || videoLoaded) tally.reducedVideo += 1;
    motion.push(
      `reduced motion: ${String(reduced.animations)} animations, ${String(reduced.moved)} moved${reduced.moved > 0 ? ` [${reduced.examples.join("; ")}]` : ""}${reduced.heroStill && !videoLoaded ? "" : " HERO VIDEO PLAYED OR LOADED"}`,
    );
    if (sample.moving) {
      const unsupported = await tab.measureStill(
        url,
        STILL_WIDTH,
        "unsupported",
      );
      outside.push(...offsite(tab.takeRequests()));
      tally.unsupportedMoving += unsupported.animations + unsupported.moved;
      if (unsupported.rewritten <= 0) tally.unsupportedNotFaked += 1;
      motion.push(
        `no support: ${String(unsupported.animations)} animations, ${String(unsupported.moved)} moved${unsupported.rewritten > 0 ? "" : " CONDITIONS NOT FOUND"}`,
      );
    }
  }
  if (sample?.heroVideo === true) {
    const hero = await tab.measureHeroVideo(url);
    outside.push(...offsite(tab.takeRequests()));
    tally.heroChecked += 1;
    const works =
      hero !== null &&
      hero.playing &&
      hero.buttonShown &&
      hero.pausedByEnter &&
      hero.labelAfterPause === "Play the background video" &&
      hero.outlineShown &&
      hero.playingBySpace;
    if (!works) tally.heroFailed += 1;
    motion.push(
      `hero video: ${works ? "plays after load, Enter pauses, Space plays" : `NOT WORKING ${JSON.stringify(hero)}`}`,
    );
  }
  if ((sample?.bookingFrames ?? 0) > 0) {
    outside.push(...offsite(tab.takeRequests()));
    const booking = await tab.measureBookingTap(url);
    tally.bookingChecked += 1;
    const works =
      booking.found &&
      booking.before === 0 &&
      booking.loadedAfter &&
      booking.fallback;
    if (!works) tally.bookingFailed += 1;
    motion.push(
      `booking frame: ${works ? "nothing asked of the provider before the tap, the calendar asked for after it" : `NOT WORKING ${JSON.stringify(booking)}`}`,
    );
  }
  tally.offsite += outside.length;
  if (outside.length > 0) {
    motion.push(`REQUESTS OFF THE SITE: ${outside.join(" ")}`);
  }
  return {
    line: `${site}, ${page}, ${[...cells, ...bars, ...covers, ...motion].join(", ")}`,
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
    offsite,
    motionPages,
    motionTargets,
    motionChecked,
    motionUnfinished,
    motionAtLoad,
    motionNested,
    motionFirstOrShell,
    stillPages,
    reducedMoving,
    reducedVideo,
    unsupportedMoving,
    unsupportedNotFaked,
    heroChecked,
    heroFailed,
    bookingChecked,
    bookingFailed,
  } = total;
  const motionFaults =
    motionUnfinished + motionAtLoad + motionNested + motionFirstOrShell;
  if (offsite > 0) {
    console.error(
      `check-reflow: ${String(offsite)} requests went to another host before any tap. A page may load only its own files until the visitor taps.`,
    );
  } else {
    console.log(
      "check-reflow: no page asked any other host for anything before a tap.",
    );
  }
  if (motionFaults > 0) {
    console.error(
      `check-reflow: motion: ${String(motionUnfinished)} elements faded or out of place once shown, ${String(motionAtLoad)} animations running at load, ${String(motionNested)} nested, ${String(motionFirstOrShell)} in a first section or the shell.`,
    );
  } else if (motionPages > 0) {
    console.log(
      `check-reflow: motion: on ${String(motionPages)} pages, ${String(motionTargets)} moving elements, every one finished when shown (${String(motionChecked)} checks at ${MOTION_WIDTHS.map((w) => `${String(w)}px`).join(" and ")}); nothing runs at load.`,
    );
  }
  if (
    reducedMoving + reducedVideo + unsupportedMoving + unsupportedNotFaked >
    0
  ) {
    console.error(
      `check-reflow: still pages: ${String(reducedMoving)} moving with reduced motion, ${String(reducedVideo)} hero videos played or loaded, ${String(unsupportedMoving)} moving without support, ${String(unsupportedNotFaked)} pages whose support conditions were not found.`,
    );
  } else if (stillPages > 0) {
    console.log(
      `check-reflow: with reduced motion, and without scroll-timeline support, nothing moves or fades on ${String(stillPages)} pages, and no hero video plays or loads.`,
    );
  }
  if (bookingFailed > 0) {
    console.error(
      `check-reflow: the booking frame failed on ${String(bookingFailed)} of ${String(bookingChecked)} pages: it must ask the provider for nothing before its button is tapped, and for the calendar after.`,
    );
  } else if (bookingChecked > 0) {
    console.log(
      `check-reflow: on ${String(bookingChecked)} pages the booking frame asked the provider for nothing until its button was tapped, then for the calendar, with the new-tab link on the page throughout.`,
    );
  }
  if (heroFailed > 0) {
    console.error(
      `check-reflow: the hero video's pause and play button failed on ${String(heroFailed)} of ${String(heroChecked)} pages.`,
    );
  } else if (heroChecked > 0) {
    console.log(
      `check-reflow: the hero video plays after load, and its button pauses it by Enter and plays it by Space, on ${String(heroChecked)} pages.`,
    );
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
    periodsOut > 0 ||
    offsite > 0 ||
    motionFaults > 0 ||
    reducedMoving + reducedVideo + unsupportedMoving + unsupportedNotFaked >
      0 ||
    heroFailed > 0 ||
    bookingFailed > 0
    ? 1
    : 0;
}

process.exitCode = await main(process.argv.slice(2));
