/**
 * The site preview in a real browser, for `make check-studio-browser`
 * (`check-browser.ts` calls `checkPreview`). With every fixture site saved
 * through the API, it checks that:
 *
 * - each width (375, 768, 1280) shows the frame at that width, with the
 *   theme's fonts loaded and every stand-in image drawn, with JavaScript on
 *   and off, and every page of the site is reachable from the switcher;
 * - in windows of 320 to 1280px each width stays exact and unscaled, and a
 *   frame wider than its box scrolls in the box, never the page;
 * - every link on every page of every fixture, clicked with the mouse inside
 *   the frame at 1280 and at 375 (with the phone menu open), asks no other
 *   host for anything, and only the site's own page links move the top page,
 *   to the preview of that page (condition A of the plan);
 * - a version saved through the API, and one saved in another tab, show in
 *   an open preview without a reload; with JavaScript off the page stays as
 *   it was until "Check for a newer version";
 * - script run inside the frame, standing in for escaping having failed,
 *   can't read the app's cookies, storage or page, can't call the app or the
 *   API, and can't add a script; and even with the frame's policy switched
 *   off, its requests to the app carry no session cookie.
 *
 * Chrome may run the sandboxed frame in a process of its own: the frame is
 * then an attached target with its own DevTools session. Both cases are
 * handled: every execution context and request is tracked with its session.
 */
import { writeFile, readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import type { Tab } from "@taban/headless-chrome";

import { ROOT } from "./test-stack.ts";
import type { Stack } from "./test-stack.ts";

const FIXTURES = [
  "clovermint-lawn-co",
  "copperlark-plumbing",
  "fern-and-fade-studio",
  "ironquill-barbers",
  "lumenpetal-nail-studio",
  "quillfeather-kitchen",
];
const WIDTHS = [375, 768, 1280];
const SESSION_COOKIE = "__Host-taban-session";

type Report = (ok: boolean, line: string) => void;

interface Context {
  readonly contextId: number;
  readonly sessionId: string | undefined;
  readonly origin: string;
}

interface Request {
  /** The address asked for, then each address it was redirected to. */
  readonly urls: string[];
  readonly sessionId: string | undefined;
  blocked: boolean;
  /** Whether the headers actually sent were seen. */
  seen: boolean;
  cookie: boolean;
}

/** Every execution context and request in the tab and the frames attached to it. */
export class Watcher {
  readonly #tab: Tab;
  readonly #origin: string;
  readonly contexts = new Map<string, Context>();
  readonly requests = new Map<string, Request>();
  /** Switch off the content security policy in every frame target from now on. */
  bypass = false;
  readonly #sessions = new Set<string>();

  constructor(tab: Tab, origin: string) {
    this.#tab = tab;
    this.#origin = origin;
    const key = (id: unknown, sessionId: string | undefined): string =>
      `${sessionId ?? "tab"}:${String(id)}`;
    tab.on("Target.attachedToTarget", (params) => {
      const sessionId = params?.sessionId as string | undefined;
      if (sessionId === undefined) return;
      this.#sessions.add(sessionId);
      void (async () => {
        for (const domain of ["Runtime", "Network", "Page", "Log"])
          await tab.send(`${domain}.enable`, {}, sessionId).catch(() => null);
        if (this.bypass) {
          await tab
            .send("Page.setBypassCSP", { enabled: true }, sessionId)
            .catch(() => null);
        }
        // Held until here (`waitForDebuggerOnStart`), so it loads set up.
        await tab
          .send("Runtime.runIfWaitingForDebugger", {}, sessionId)
          .catch(() => null);
      })();
    });
    tab.on("Target.detachedFromTarget", (params) => {
      const gone = params?.sessionId as string | undefined;
      if (gone !== undefined) this.#sessions.delete(gone);
      for (const [name, context] of this.contexts) {
        if (context.sessionId === gone) this.contexts.delete(name);
      }
    });
    tab.on("Runtime.executionContextCreated", (params, sessionId) => {
      const context = params?.context as
        | {
            id: number;
            origin: string;
            auxData?: { frameId?: string; isDefault?: boolean };
          }
        | undefined;
      if (context?.auxData?.isDefault !== true) return;
      this.contexts.set(key(context.auxData.frameId, sessionId), {
        contextId: context.id,
        sessionId,
        origin: context.origin,
      });
    });
    tab.on("Runtime.executionContextDestroyed", (params, sessionId) => {
      const id = params?.executionContextId;
      for (const [name, context] of this.contexts) {
        if (context.contextId === id && context.sessionId === sessionId)
          this.contexts.delete(name);
      }
    });
    tab.on("Runtime.executionContextsCleared", (_params, sessionId) => {
      for (const [name, context] of this.contexts) {
        if (context.sessionId === sessionId) this.contexts.delete(name);
      }
    });
    tab.on("Network.requestWillBeSent", (params, sessionId) => {
      const url = params?.request?.url ?? "";
      const id = key(params?.requestId, sessionId);
      const known = this.requests.get(id);
      if (known === undefined) {
        this.requests.set(id, {
          urls: [url],
          sessionId,
          blocked: false,
          seen: false,
          cookie: false,
        });
      } else {
        known.urls.push(url);
      }
    });
    tab.on("Network.loadingFailed", (params, sessionId) => {
      const request = this.requests.get(key(params?.requestId, sessionId));
      if (request !== undefined && params?.blockedReason !== undefined)
        request.blocked = true;
    });
    tab.on("Network.requestWillBeSentExtraInfo", (params, sessionId) => {
      const headers = (params?.headers ?? {}) as Record<string, string>;
      const cookie = Object.entries(headers).some(
        ([name, value]) =>
          name.toLowerCase() === "cookie" && value.includes(SESSION_COOKIE),
      );
      const id = key(params?.requestId, sessionId);
      const request = this.requests.get(id) ?? {
        urls: [],
        sessionId,
        blocked: false,
        seen: false,
        cookie: false,
      };
      request.seen = true;
      request.cookie ||= cookie;
      this.requests.set(id, request);
    });
  }

  async start(): Promise<void> {
    await this.#tab.send("Target.setAutoAttach", {
      autoAttach: true,
      waitForDebuggerOnStart: true,
      flatten: true,
    });
  }

  /** Switches the policy off or on in the tab and every frame target. */
  async setBypass(enabled: boolean): Promise<void> {
    this.bypass = enabled;
    await this.#tab.send("Page.setBypassCSP", { enabled });
    for (const sessionId of this.#sessions) {
      await this.#tab
        .send("Page.setBypassCSP", { enabled }, sessionId)
        .catch(() => null);
    }
  }

  /** The contexts of the preview: every frame whose origin isn't the app's. */
  frames(): Context[] {
    return [...this.contexts.values()].filter(
      (context) => context.origin !== this.#origin,
    );
  }

  /** Requests made to another host that the browser didn't refuse itself. */
  offsite(): string[] {
    return [...this.requests.values()]
      .filter((request) => !request.blocked)
      .flatMap((request) => request.urls)
      .filter(
        (url) =>
          url !== "" &&
          !url.startsWith(this.#origin) &&
          !/^(data|about|blob|chrome):/.test(url),
      );
  }
}

/** Runs `expression` in a frame's context, as if clicked when `gesture`. */
export function inFrame(
  tab: Tab,
  frame: Context,
  expression: string,
  gesture = false,
): Promise<unknown> {
  return tab.evaluate(expression, {
    contextId: frame.contextId,
    ...(frame.sessionId === undefined ? {} : { sessionId: frame.sessionId }),
    userGesture: gesture,
  });
}

/**
 * Waits for the preview frame of the page in the tab to be loaded, its fonts
 * ready, and returns its context: the one whose document came from the frame
 * route (the booking panel's frame is another).
 */
export async function previewFrame(
  tab: Tab,
  watcher: Watcher,
): Promise<Context | undefined> {
  for (let tries = 0; tries < 150; tries++) {
    for (const frame of watcher.frames()) {
      const ready = await inFrame(
        tab,
        frame,
        `location.pathname.startsWith("/api/sites/") && document.readyState === "complete"`,
      ).catch(() => false);
      if (ready === true) {
        await inFrame(tab, frame, "document.fonts.ready.then(() => true)");
        return frame;
      }
    }
    await sleep(100);
  }
  return undefined;
}

/**
 * The preview frame first, then the frames inside it, such as a booking
 * panel. With `menus`, opens every `<details>` in the preview first, as a
 * visitor taps the phone menu open.
 */
async function framesNow(
  tab: Tab,
  watcher: Watcher,
  menus = false,
): Promise<Context[]> {
  const preview = await previewFrame(tab, watcher);
  if (preview === undefined) return [];
  if (menus) {
    await inFrame(
      tab,
      preview,
      `document.querySelectorAll("details").forEach((d) => { d.open = true; })`,
    );
  }
  const others = watcher
    .frames()
    .filter((frame) => frame !== preview)
    .sort((a, b) => a.contextId - b.contextId);
  return [preview, ...others];
}

/** Opens a site's page at `url` and returns the preview's frames. */
async function openPage(
  tab: Tab & { navigate(url: string): Promise<void> },
  watcher: Watcher,
  url: string,
): Promise<Context[]> {
  await tab.navigate(url);
  return framesNow(tab, watcher, url.endsWith("&width=375"));
}

/**
 * The link at `index` in frame `which` (0 the preview, then the frames in
 * it), scrolled into view: its address, where it opens, and the point in the
 * tab's own coordinates a mouse would click, or null when no pointer can
 * reach it (hidden at this width, clipped to nothing, or under something).
 */
async function linkAt(
  tab: Tab,
  frames: readonly Context[],
  which: number,
  index: number,
): Promise<{
  href: string;
  target: string;
  point: { x: number; y: number } | null;
} | null> {
  const preview = frames[0];
  const frame = frames[which];
  if (preview === undefined || frame === undefined) return null;
  await tab.evaluate(
    `document.querySelector("main iframe").scrollIntoView({ block: "start" })`,
  );
  if (which > 0) {
    await inFrame(
      tab,
      preview,
      `document.querySelectorAll("iframe")[${String(which - 1)}]?.scrollIntoView({ block: "start" })`,
    );
  }
  const found = (await inFrame(
    tab,
    frame,
    `(() => {
      const a = document.querySelectorAll("a[href]")[${String(index)}];
      if (!a) return null;
      const target = a.target || document.querySelector("base")?.target || "";
      a.scrollIntoView({ block: "center", inline: "center" });
      const box = a.getBoundingClientRect();
      const x = box.left + box.width / 2, y = box.top + box.height / 2;
      const hit = box.width > 2 && box.height > 2 ? document.elementFromPoint(x, y) : null;
      return { href: a.getAttribute("href"), target, point: hit && a.contains(hit) ? { x, y } : null };
    })()`,
  ).catch(() => null)) as {
    href: string;
    target: string;
    point: { x: number; y: number } | null;
  } | null;
  if (found?.point == null) return found;
  // From the link's frame out to the tab: add each frame's place.
  let { x, y } = found.point;
  if (which > 0) {
    const inner = (await inFrame(
      tab,
      preview,
      `(() => { const r = document.querySelectorAll("iframe")[${String(which - 1)}].getBoundingClientRect(); return { x: r.left, y: r.top }; })()`,
    )) as { x: number; y: number };
    x += inner.x;
    y += inner.y;
  }
  // A frame wider than its box scrolls inside it: bring the link into the
  // box's view, then take the visible part of the box as the limit.
  const outer = (await tab.evaluate(
    `(() => {
      const frame = document.querySelector("main iframe");
      const box = frame.parentElement;
      box.scrollLeft = Math.max(0, ${String(x)} - box.clientWidth / 2);
      const f = frame.getBoundingClientRect(), b = box.getBoundingClientRect();
      return { x: f.left, y: f.top, left: Math.max(b.left, 0), top: Math.max(b.top, 0),
               right: Math.min(b.right, innerWidth), bottom: Math.min(b.bottom, innerHeight) };
    })()`,
  )) as {
    x: number;
    y: number;
    left: number;
    top: number;
    right: number;
    bottom: number;
  };
  x += outer.x;
  y += outer.y;
  const inside =
    x > outer.left && x < outer.right && y > outer.top && y < outer.bottom;
  return { ...found, point: inside ? { x, y } : null };
}

/** A left click with the mouse, at a point in the tab. */
async function mouseClick(
  tab: Tab,
  point: { readonly x: number; readonly y: number },
): Promise<void> {
  const at = { x: point.x, y: point.y, button: "left", clickCount: 1 };
  await tab.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: at.x,
    y: at.y,
  });
  await tab.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at });
  await tab.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at });
}

/** An API call as `user`, from another device. */
async function api(
  stack: Stack,
  token: string,
  path: string,
  body: unknown,
): Promise<{ id: string; number?: number }> {
  const response = await fetch(`${stack.base_url}${path}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (response.status !== 201)
    throw new Error(`POST ${path} answered ${String(response.status)}`);
  return (await response.json()) as { id: string; number?: number };
}

async function fixture(slug: string): Promise<Record<string, unknown>> {
  return JSON.parse(
    await readFile(join(ROOT, "fixtures/sites", slug, "site.json"), "utf8"),
  ) as Record<string, unknown>;
}

/** Waits until `expression` is true in the tab, for up to 15 seconds. */
async function until(tab: Tab, expression: string): Promise<boolean> {
  for (let tries = 0; tries < 150; tries++) {
    if ((await tab.evaluate(expression)) === true) return true;
    await sleep(100);
  }
  return false;
}

export async function checkPreview(options: {
  readonly tab: Tab & {
    navigate(url: string): Promise<void>;
    width(width: number): Promise<void>;
  };
  readonly stack: Stack;
  readonly origin: string;
  readonly token: string;
  readonly report: Report;
}): Promise<{ readonly sitePath: string }> {
  const { tab, stack, origin, token, report } = options;
  const watcher = new Watcher(tab, origin);
  await watcher.start();

  const client = await api(stack, token, "/v1/clients", {
    name: "Preview Check Fixtures",
    business_kind: "trade",
    status: "active",
  });
  const sites = new Map<string, { id: string; version: string }>();
  for (const slug of FIXTURES) {
    const site = await api(stack, token, `/v1/clients/${client.id}/sites`, {
      name: slug,
    });
    const version = await api(stack, token, `/v1/sites/${site.id}/versions`, {
      base_version_id: null,
      site_file: await fixture(slug),
    });
    sites.set(slug, { id: site.id, version: version.id });
  }
  const first = sites.get(FIXTURES[0] ?? "") ?? { id: "", version: "" };
  const sitePath = `/sites/${first.id}`;

  // --- widths, JavaScript on and off ----------------------------------------
  await tab.width(1280);
  for (const scripts of [true, false]) {
    await tab.send("Emulation.setScriptExecutionDisabled", { value: !scripts });
    const seen: string[] = [];
    let good = true;
    for (const width of WIDTHS) {
      await tab.navigate(`${origin}${sitePath}?page=&width=${String(width)}`);
      const frame = await previewFrame(tab, watcher);
      const drawn = await tab.evaluate(
        `Math.round(document.querySelector("main iframe").getBoundingClientRect().width)`,
      );
      const inside =
        frame === undefined
          ? undefined
          : await inFrame(
              tab,
              frame,
              `Promise.all([...document.images].map((image) => {
                 // Lazy images below the fold: load them now, and draw each.
                 image.loading = "eager";
                 return image.decode().then(() => image.naturalWidth > 0, () => false);
               })).then((drawn) => ({
                 width: innerWidth,
                 fonts: [...document.fonts].filter((f) => f.status === "loaded").length,
                 images: drawn.length,
                 drawn: drawn.every(Boolean),
               }))`,
            );
      const got = inside as
        | { width: number; fonts: number; images: number; drawn: boolean }
        | undefined;
      const fine =
        drawn === width &&
        got?.width === width &&
        got.fonts > 0 &&
        got.images > 0 &&
        got.drawn;
      good &&= fine;
      seen.push(
        `${String(width)}: frame ${String(drawn)}px, inside ${String(got?.width)}px, ${String(got?.fonts)} fonts, ${String(got?.images)} images ${got?.drawn === true ? "drawn" : "BROKEN"}`,
      );
    }
    report(
      good,
      `the preview shows each width with its fonts and stand-ins, JavaScript ${scripts ? "on" : "off"} (${seen.join("; ")})`,
    );

    const reached: string[] = [];
    const pages = (await tab.evaluate(
      `[...document.querySelectorAll('nav[aria-labelledby="pages-label"] a')].map((a) => a.getAttribute("href"))`,
    )) as string[];
    for (const href of pages) {
      await tab.navigate(`${origin}${href}`);
      const frame = await previewFrame(tab, watcher);
      const path =
        frame === undefined
          ? ""
          : String(await inFrame(tab, frame, "location.search"));
      const page = new URL(href, origin).searchParams.get("page") ?? "";
      if (new URLSearchParams(path).get("page") === page) reached.push(page);
    }
    report(
      pages.length > 1 && reached.length === pages.length,
      `every page of the site is reachable from the switcher, JavaScript ${scripts ? "on" : "off"} (${reached.map((page) => JSON.stringify(page)).join(", ")})`,
    );
  }
  await tab.send("Emulation.setScriptExecutionDisabled", { value: false });

  // --- each preview width in each window, scrolled in its box, never scaled ----
  const misdrawn: string[] = [];
  for (const window of [320, 375, 768, 1024, 1280]) {
    await tab.width(window);
    for (const width of WIDTHS) {
      await tab.navigate(`${origin}${sitePath}?page=&width=${String(width)}`);
      const got = (await tab.evaluate(`(() => {
        const frame = document.querySelector("main iframe"), box = frame.parentElement;
        const style = getComputedStyle(frame), root = document.documentElement;
        box.scrollLeft = 1e6;
        const edge = frame.getBoundingClientRect().right <= box.getBoundingClientRect().right + 0.5;
        return {
          drawn: frame.getBoundingClientRect().width,
          laid: frame.offsetWidth,
          inside: frame.clientWidth,
          untouched: [style.transform, style.zoom, style.scale].join(" "),
          scrolls: box.scrollWidth > box.clientWidth,
          edge,
          page: root.scrollWidth <= root.clientWidth,
        };
      })()`)) as {
        drawn: number;
        laid: number;
        inside: number;
        untouched: string;
        scrolls: boolean;
        edge: boolean;
        page: boolean;
      };
      // Only the phone view narrows, on a window narrower than it.
      const wanted = width === 375 ? Math.min(width, window) : width;
      if (
        got.drawn !== wanted ||
        got.laid !== wanted ||
        got.inside !== wanted ||
        got.untouched !== "none 1 none" ||
        (width >= window && width > 375 && !got.scrolls) ||
        (width === 375 && got.scrolls) ||
        !got.edge ||
        !got.page
      )
        misdrawn.push(
          `${String(width)} in ${String(window)}: ${JSON.stringify(got)}`,
        );
    }
  }
  report(
    misdrawn.length === 0,
    `each preview width is exact and unscaled in windows of 320 to 1280px, a wide one scrolling in its own box and never the page${misdrawn.length === 0 ? "" : `: ${misdrawn.slice(0, 4).join("; ")}`}`,
  );
  await tab.width(1280);

  // --- every link, on every page of every fixture -----------------------------
  // Clicked as a visitor does, with the mouse, at 1280 and at 375 with the
  // phone menu open, so every link a visitor can reach is clicked at one
  // width or the other. A link no pointer can reach at either width (the
  // skip link, which only a keyboard reaches) is listed.
  watcher.requests.clear();
  let clicked = 0;
  const wrong: string[] = [];
  const clickedHrefs = new Set<string>();
  const selfLoads: string[] = [];
  const unreached = new Set<string>();
  for (const [slug, site] of sites) {
    const pages = ((await fixture(slug)).pages as { slug: string }[]).map(
      (page) => page.slug,
    );
    for (const width of [1280, 375]) {
      for (const page of pages) {
        const here = `${origin}/sites/${site.id}?page=${encodeURIComponent(page)}&width=${String(width)}`;
        let frames = await openPage(tab, watcher, here);
        let which = 0;
        // An index, not for-of: a click may replace the frames, and the list
        // is found again after it.
        while (which < frames.length) {
          const start = frames[which];
          which += 1;
          if (start === undefined) continue;
          const count = Number(
            await inFrame(
              tab,
              start,
              `document.querySelectorAll("a[href]").length`,
            ).catch(() => 0),
          );
          for (let index = 0; index < count; index++) {
            const link = await linkAt(tab, frames, which - 1, index);
            if (link === null) {
              wrong.push(
                `${slug} ${JSON.stringify(page)}: link ${String(index)} couldn't be read`,
              );
              continue;
            }
            const key = `${slug} ${page} ${link.href}`;
            if (link.point === null) {
              unreached.add(key);
              continue;
            }
            // A click proves itself: the link's frame records which link the
            // click event reached. A new top document, even at the same
            // address (the page's own link reloads it), has a new time
            // origin. Headless Chrome can take a frame to catch up with a
            // scroll, so a click that reached nothing is tried again.
            const linkFrame = frames[which - 1];
            if (linkFrame === undefined) break;
            const loaded = "String(performance.timeOrigin)";
            const expected = link.target === "_top";
            let point = link.point;
            let moved = false;
            let reached: string | null = null;
            let replaced = false;
            for (let attempt = 0; attempt < 3; attempt++) {
              // Hover first, then measure again: a hover effect (the team
              // fan-out) may move the link under the mouse.
              await tab.send("Input.dispatchMouseEvent", {
                type: "mouseMoved",
                x: point.x,
                y: point.y,
              });
              await sleep(400);
              const again = await linkAt(tab, frames, which - 1, index);
              if (again?.point != null) point = again.point;
              await tab.evaluate(
                "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))",
              );
              await sleep(100);
              await inFrame(
                tab,
                linkFrame,
                `(() => {
                  window.__tabanClick = null;
                  document.addEventListener("click", (event) => {
                    const a = event.target instanceof Element ? event.target.closest("a") : null;
                    window.__tabanClick = a ? a.getAttribute("href") : "something else";
                  }, { capture: true, once: true });
                })()`,
              ).catch(() => null);
              const before = String(await tab.evaluate(loaded));
              await mouseClick(tab, point);
              for (let waited = 0; waited < (expected ? 30 : 3); waited++) {
                await sleep(100);
                const now = String(
                  await tab.evaluate(loaded).catch(() => before),
                );
                if (now !== before) {
                  moved = true;
                  break;
                }
              }
              if (moved) break;
              const seen = await inFrame(
                tab,
                linkFrame,
                "window.__tabanClick",
              ).catch(() => null);
              reached = typeof seen === "string" ? seen : null;
              if (reached !== null) break;
              // The link's own frame went: it tried to load the link in
              // itself (a booking panel's button), which the frame's policy
              // refuses. The hosts check below shows nothing was asked for.
              if (![...watcher.contexts.values()].includes(linkFrame)) {
                replaced = true;
                break;
              }
            }
            clicked += 1;
            clickedHrefs.add(key);
            if (replaced) {
              selfLoads.push(link.href);
              if (link.target !== "_self") {
                wrong.push(
                  `${slug} ${JSON.stringify(page)} at ${String(width)}: ${link.href} (${link.target || "no target"}) replaced its frame`,
                );
              }
            } else if (!moved && reached !== link.href) {
              wrong.push(
                `${slug} ${JSON.stringify(page)} at ${String(width)}: the click on ${link.href} reached ${reached ?? "nothing"}`,
              );
            }
            if (moved) await sleep(300);
            const after = String(await tab.evaluate("location.href"));
            const within =
              after.startsWith(`${origin}/sites/${site.id}?page=`) &&
              after.endsWith(`&width=${String(width)}`);
            if (moved !== expected || (moved && !within)) {
              wrong.push(
                `${slug} ${JSON.stringify(page)} at ${String(width)}: ${link.href} (${link.target || "no target"}) ${moved ? `moved the page to ${after}` : "did not move the page"}`,
              );
            }
            if (moved || !link.href.startsWith("#")) {
              // Anything that may have changed the frames: find them again.
              frames = moved
                ? await openPage(tab, watcher, here)
                : await framesNow(tab, watcher, width === 375);
            }
          }
        }
      }
    }
  }
  const never = [...unreached].filter((key) => !clickedHrefs.has(key));
  report(
    clicked > 100 &&
      wrong.length === 0 &&
      never.every((key) => key.endsWith(" #main")),
    `every link clicked with the mouse in the frame (${String(clicked)} clicks on ${String(sites.size)} fixture sites, at 1280 and 375): only the site's own page links move the page, to their preview; ${String(selfLoads.length)} booking buttons tried to load their calendar in their own panel and were refused; never reached by a pointer: ${never.length === 0 ? "none" : [...new Set(never.map((key) => key.split(" ").at(-1)))].join(", ")}${wrong.length ? `; wrong: ${wrong.slice(0, 5).join(" | ")}` : ""}`,
  );
  const offsite = watcher.offsite();
  report(
    offsite.length === 0,
    `no click in the preview asked another host for anything${offsite.length ? `: ${offsite.slice(0, 5).join(", ")}` : ""}`,
  );

  // --- live updates ---------------------------------------------------------
  await tab.navigate(`${origin}${sitePath}`);
  let current = first.version;
  const latest = async (): Promise<string> => {
    const response = await fetch(
      `${stack.base_url}/v1/sites/${first.id}/versions?limit=1`,
      { headers: { authorization: `Bearer ${token}` } },
    );
    const page = (await response.json()) as { items: { id: string }[] };
    return page.items[0]?.id ?? "";
  };
  const save = async (): Promise<string> => {
    const saved = await api(stack, token, `/v1/sites/${first.id}/versions`, {
      base_version_id: current,
      site_file: await fixture(FIXTURES[0] ?? ""),
    });
    current = saved.id;
    return saved.id;
  };
  const shows = (id: string): string =>
    `document.querySelector("main iframe")?.getAttribute("src")?.includes("/frame/${id}?") ?? false`;
  const fromApi = await save();
  const updated = await until(tab, shows(fromApi));
  const said = String(
    await tab.evaluate(
      `document.querySelector("[data-live-version]")?.textContent ?? ""`,
    ),
  );
  report(
    updated && said === "Now showing version 2.",
    `a version saved through the API shows in an open preview without a reload ("${said}")`,
  );

  const folder = await mkdtemp(join(tmpdir(), "taban-preview-"));
  const file = join(folder, "site.json");
  await writeFile(file, JSON.stringify(await fixture(FIXTURES[0] ?? "")));
  let otherTab = false;
  let otherTabProblem = "";
  try {
    const created = await tab.send("Target.createTarget", {
      url: `${origin}${sitePath}`,
    });
    const targetId = (created.result as unknown as { targetId: string })
      .targetId;
    const attached = await tab.send("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    const other = (attached.result as unknown as { sessionId: string })
      .sessionId;
    await tab.send("Runtime.enable", {}, other);
    for (let tries = 0; tries < 100; tries++) {
      const ready = await tab.evaluate(
        `document.readyState === "complete" && !!document.querySelector("#site-file")`,
        { sessionId: other },
      );
      if (ready === true) break;
      await sleep(100);
    }
    const root = await tab.send("DOM.getDocument", {}, other);
    const nodeId = (
      (
        await tab.send(
          "DOM.querySelector",
          {
            nodeId: (root.result as unknown as { root: { nodeId: number } })
              .root.nodeId,
            selector: "#site-file",
          },
          other,
        )
      ).result as unknown as { nodeId: number }
    ).nodeId;
    await tab.send("DOM.setFileInputFiles", { files: [file], nodeId }, other);
    await tab.evaluate(
      `document.querySelector("#site-file").form.querySelector("button[type=submit]").click()`,
      { sessionId: other },
    );
    for (let tries = 0; tries < 150; tries++) {
      const done = await tab.evaluate(
        `document.body.innerText.includes("Saved as version 3.")`,
        { sessionId: other },
      );
      if (done === true) {
        otherTab = true;
        break;
      }
      await sleep(100);
    }
    await tab.send("Target.closeTarget", { targetId });
  } catch (error) {
    otherTabProblem = error instanceof Error ? error.message : String(error);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
  current = await latest();
  const third = await until(
    tab,
    `document.querySelector("[data-live-version]")?.textContent === "Now showing version 3."`,
  );
  report(
    otherTab && third,
    `a version saved in another tab's form shows in an open preview without a reload${otherTabProblem ? ` (${otherTabProblem})` : ""}`,
  );

  await tab.send("Emulation.setScriptExecutionDisabled", { value: true });
  await tab.navigate(`${origin}${sitePath}`);
  const before = String(
    await tab.evaluate(`document.querySelector("main iframe").src`),
  );
  const fourth = await save();
  await sleep(7_000);
  const still = String(
    await tab.evaluate(`document.querySelector("main iframe").src`),
  );
  const href = String(
    await tab.evaluate(
      `[...document.querySelectorAll("main a")].find((a) => a.textContent === "Check for a newer version")?.getAttribute("href") ?? ""`,
    ),
  );
  await tab.navigate(`${origin}${href}`);
  const checked = await tab.evaluate(shows(fourth));
  await tab.send("Emulation.setScriptExecutionDisabled", { value: false });
  report(
    still === before && href !== "" && checked === true,
    "with JavaScript off the preview stays as loaded, and 'Check for a newer version' shows the newer one",
  );

  // --- the sandbox holds ------------------------------------------------------
  const hostile = await fixture(FIXTURES[0] ?? "");
  (hostile.business as Record<string, unknown>).name =
    '</title></style><script>parent.document.title="x"</script>';
  const evil = await api(stack, token, `/v1/clients/${client.id}/sites`, {
    name: "hostile",
  });
  await api(stack, token, `/v1/sites/${evil.id}/versions`, {
    base_version_id: null,
    site_file: hostile,
  });
  await tab.navigate(`${origin}/sites/${evil.id}`);
  const frame = await previewFrame(tab, watcher);
  const title = String(await tab.evaluate("document.title"));
  const tried =
    frame === undefined
      ? {}
      : ((await inFrame(
          tab,
          frame,
          `(async () => {
            const out = {};
            const attempt = (name, run) => {
              try { out[name] = "allowed: " + String(run()); }
              catch (error) { out[name] = "refused: " + error.name; }
            };
            attempt("cookie", () => document.cookie);
            attempt("storage", () => localStorage.length);
            attempt("parent", () => parent.document.title);
            attempt("top", () => top.location.href);
            for (const [name, path] of [["api", "/v1/me"], ["app", "/clients"]]) {
              try { await fetch(path, { credentials: "include" }); out[name] = "allowed"; }
              catch (error) { out[name] = "refused: " + error.name; }
            }
            const script = document.createElement("script");
            script.textContent = "window.__tabanRan = true";
            document.body.append(script);
            out.script = window.__tabanRan === true ? "ran" : "refused";
            return out;
          })()`,
        )) as Record<string, string>);
  const expected: Record<string, string> = {
    cookie: "refused: SecurityError",
    storage: "refused: SecurityError",
    parent: "refused: SecurityError",
    top: "refused: SecurityError",
    api: "refused: TypeError",
    app: "refused: TypeError",
    script: "refused",
  };
  report(
    title !== "x" &&
      Object.entries(expected).every(([name, value]) => tried[name] === value),
    `script run inside the frame of a hostile site file reaches nothing of the app: ${JSON.stringify(tried)}`,
  );

  // The policy switched off as well: the opaque origin alone keeps the
  // session out of every request the frame makes.
  await watcher.setBypass(true);
  watcher.requests.clear();
  await tab.evaluate(
    `(() => { const f = document.querySelector("main iframe"); f.src = f.src; })()`,
  );
  await sleep(500);
  const reloaded = await previewFrame(tab, watcher);
  const sent =
    reloaded === undefined
      ? "no frame"
      : await inFrame(
          tab,
          reloaded,
          `Promise.all([
             fetch("/clients", { credentials: "include", mode: "no-cors" }).then(() => "sent", (e) => e.name),
             fetch("/v1/me", { credentials: "include", mode: "no-cors" }).then(() => "sent", (e) => e.name),
           ])`,
        );
  await sleep(500);
  await watcher.setBypass(false);
  const fromFrame = [...watcher.requests.values()].filter((request) =>
    /^[^?#]*\/(clients|v1\/me)$/.test(request.urls[0] ?? ""),
  );
  report(
    Array.isArray(sent) &&
      sent.every((value) => value === "sent") &&
      fromFrame.length >= 2 &&
      fromFrame.every((request) => request.seen && !request.cookie),
    `with the frame's policy off, its requests to the app go out without the session cookie (${String(fromFrame.length)} requests, ${String(fromFrame.filter((request) => request.cookie).length)} with it)`,
  );
  return { sitePath };
}
