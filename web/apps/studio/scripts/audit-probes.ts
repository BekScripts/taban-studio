/**
 * What the accessibility audit measures inside a page: expressions run there
 * by `check-audit.ts` and `check-keyboard.ts`. Each gives a list of what is
 * wrong, empty when nothing is, unless it says otherwise.
 */

const HELPERS = `
  const shown = (e) => e.checkVisibility({ visibilityProperty: true });
  /** For screen readers only: clipped to nothing on the screen. */
  const unseen = (e) => {
    for (let a = e; a; a = a.parentElement) {
      const { width, height } = a.getBoundingClientRect();
      if ((width <= 1 && height <= 1) || getComputedStyle(a).clipPath === "inset(50%)") return true;
    }
    return false;
  };
  const words = (text) => (text ?? "").trim().replace(/\\s+/g, " ");
  const named = (e) =>
    words(e.getAttribute("aria-label") ?? e.labels?.[0]?.textContent ?? e.textContent).slice(0, 60) || e.name || e.id || e.tagName.toLowerCase();
  const kin = (e) => {
    const out = [];
    for (let a = e; a && a !== document.body && out.length < 3; a = a.parentElement)
      out.unshift(a.tagName.toLowerCase() + (a.id ? "#" + a.id : ""));
    return out.join(">");
  };
  const controls = () =>
    [...document.querySelectorAll("a[href], button, input:not([type=hidden]), select, textarea, summary")]
      .filter((e) => shown(e) && !unseen(e) && e.getAttribute("aria-hidden") !== "true");
  /** What a finger can press: a box or a radio, with the label around it. */
  const pressed = (e) =>
    ((/^(checkbox|radio)$/.test(e.type) && e.closest("label")) || e).getBoundingClientRect();
  /** The skip links sit off the screen until they have the focus. */
  const waiting = (e) => e.matches('a[href^="#"]') && e.getBoundingClientRect().bottom <= 0;
`;

const inPage = (body: string): string => `(() => {${HELPERS}${body}})()`;

/** Sideways scroll, and what sticks out, but for a box that scrolls itself. */
export const REFLOW = inPage(`
  const page = document.documentElement;
  const wrong = [];
  if (page.scrollWidth > page.clientWidth)
    wrong.push("scrolls sideways: " + page.scrollWidth + " in " + page.clientWidth);
  for (const e of document.body.querySelectorAll("*")) {
    if (!shown(e) || unseen(e)) continue;
    const { left, right } = e.getBoundingClientRect();
    if (left >= -1 && right <= page.clientWidth + 1) continue;
    let own = false;
    for (let a = e.parentElement; a && !own; a = a.parentElement)
      own = /auto|scroll/.test(getComputedStyle(a).overflowX);
    if (!own) wrong.push(kin(e) + " sticks out: " + Math.round(left) + " to " + Math.round(right));
  }
  return wrong.slice(0, 4);
`);

/**
 * Controls smaller than 24 by 24px, without WCAG's exception for spacing, or
 * less than `height` tall. Only a link inside a sentence is exempt.
 */
export const small = (height: number): string =>
  inPage(`
  const inSentence = (e) => {
    if (e.tagName !== "A") return false;
    const block = e.closest("p, li, dd, td, th, h1, h2, h3");
    return block !== null && words(block.textContent) !== words(e.textContent) && getComputedStyle(e).display === "inline";
  };
  return controls().filter((e) => !waiting(e)).flatMap((e) => {
    const { width, height } = pressed(e);
    if (width === 0 || inSentence(e) || (width >= 24 && height >= ${String(height)} - 0.5)) return [];
    return [named(e) + " is " + Math.round(width) + " by " + Math.round(height) + "px"];
  });
`);

/** Text cut off by a box that hides it, and controls on top of each other. */
export const CLIPPED = inPage(`
  const wrong = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode;
    const e = text.parentElement;
    if (!text.data.trim() || !shown(e) || unseen(e) || /^(SCRIPT|STYLE|NOSCRIPT|OPTION|TEXTAREA)$/.test(e.tagName)) continue;
    const range = document.createRange();
    range.selectNodeContents(text);
    const at = range.getBoundingClientRect();
    if (at.width === 0) continue;
    for (let a = e; a && a !== document.documentElement; a = a.parentElement) {
      const style = getComputedStyle(a);
      if (!/hidden|clip/.test(style.overflowX + style.overflowY)) continue;
      const box = a.getBoundingClientRect();
      if (at.right > box.right + 1 || at.bottom > box.bottom + 1 || at.left < box.left - 1 || at.top < box.top - 1)
        wrong.push("cut off: " + words(text.data).slice(0, 40));
    }
  }
  /** The bar that sticks to the screen is over the page by design. */
  const apart = (e) => {
    for (let a = e; a; a = a.parentElement)
      if (/sticky|fixed|absolute/.test(getComputedStyle(a).position)) return true;
    return false;
  };
  const all = controls().map((e) => ({ e, box: e.getBoundingClientRect(), apart: apart(e) }));
  for (const [i, a] of all.entries()) {
    for (const b of all.slice(i + 1)) {
      if (a.apart !== b.apart || a.e.contains(b.e) || b.e.contains(a.e)) continue;
      const across = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
      const down = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
      if (across > 1 && down > 1) wrong.push(named(a.e) + " is on top of " + named(b.e));
    }
  }
  return wrong.slice(0, 6);
`);

/** Controls that can't be scrolled to where a pointer would press them. */
export const UNUSABLE = inPage(`
  const wrong = [];
  const from = scrollY;
  for (const e of controls()) {
    if (e.disabled || waiting(e)) continue;
    e.scrollIntoView({ block: "center", inline: "center" });
    const { left, right, top, bottom, width } = pressed(e);
    if (width === 0) continue;
    const x = (left + right) / 2, y = (top + bottom) / 2;
    const label = e.closest("label");
    const hit = [[x, y], [left + 6, y], [right - 6, y], [x, top + 4], [x, bottom - 4]].some(([px, py]) => {
      const under = document.elementFromPoint(px, py);
      return under !== null && (e.contains(under) || label?.contains(under) === true);
    });
    if (!hit) wrong.push("can't press " + named(e));
  }
  scrollTo(0, from);
  return wrong.slice(0, 6);
`);

/** What still moves for someone who asked for less motion. */
export const MOTION = inPage(`
  const long = (value) => value.split(",").some((part) => parseFloat(part) * (part.includes("ms") ? 1 : 1000) > 10);
  const wrong = [];
  for (const e of document.querySelectorAll("*")) {
    for (const part of [null, "::before", "::after"]) {
      const style = getComputedStyle(e, part);
      if (part !== null && style.content === "none") continue;
      if (style.transitionProperty !== "none" && long(style.transitionDuration)) wrong.push("a transition on " + kin(e));
      if (style.animationName !== "none" && long(style.animationDuration)) wrong.push("an animation on " + kin(e));
      if (style.scrollBehavior === "smooth") wrong.push("smooth scrolling on " + kin(e));
    }
  }
  const running = document.getAnimations().length;
  if (running > 0) wrong.push(running + " animations running");
  return wrong.slice(0, 4);
`);

/** The page's ids used twice: a link or a label then reaches only the first. */
export const REPEATED_IDS = inPage(`
  const ids = [...document.querySelectorAll("[id]")].map((e) => e.id);
  return [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))].map((id) => "the id " + id + " is on two elements");
`);

/** One message on the page, and how it is drawn. */
export interface Drawn {
  readonly role: "alert" | "status";
  readonly text: string;
  /** How it is drawn: `danger`, `warning`, `notice`, `saved`, `plain`, or what it is instead. */
  readonly look: string;
}

/**
 * Every message on the page with something to say, and its look: the tint,
 * the edges and the text colour, named when they are one of the design's.
 * The live-update line and Next.js's own page announcer are left out.
 */
export const MESSAGES = inPage(`
  const looks = {
    danger: "rgb(251, 234, 231), left edge 4px rgb(179, 38, 30), text rgb(27, 31, 30)",
    warning: "rgb(251, 240, 219), left edge 4px rgb(138, 83, 0), text rgb(27, 31, 30)",
    notice: "rgb(226, 238, 236), left edge 4px rgb(15, 94, 91), text rgb(27, 31, 30)",
    saved: "rgb(229, 241, 232), dot rgb(31, 107, 61), text rgb(27, 31, 30)",
  };
  return [...document.querySelectorAll('[role="alert"], [role="status"]')]
    .filter((e) => shown(e) && words(e.textContent) !== "" && !e.matches("[data-live-version]"))
    .map((e) => {
      const style = getComputedStyle(e);
      const dot = getComputedStyle(e, "::before");
      const edges = ["Left", "Top", "Right", "Bottom"]
        .filter((side) => parseFloat(style["border" + side + "Width"]) > 0)
        .map((side) => side.toLowerCase() + " edge " + style["border" + side + "Width"] + " " + style["border" + side + "Color"]);
      const drawn = [
        style.backgroundColor,
        ...edges,
        ...(dot.content === "none" ? [] : ["dot " + dot.backgroundColor]),
        "text " + style.color,
      ].join(", ");
      const plain = style.backgroundColor === "rgba(0, 0, 0, 0)" && edges.length === 0;
      const look = Object.entries(looks).find(([, value]) => value === drawn)?.[0]
        ?? (unseen(e) || plain ? "plain" : drawn);
      return { role: e.getAttribute("role"), text: words(e.innerText || e.textContent), look };
    });
`);

/** The box around the paragraph that says a page has nothing yet. */
export const emptyLook = (text: string): string =>
  inPage(`
  const line = [...document.querySelectorAll("main p")].find((p) => shown(p) && words(p.textContent).startsWith(${JSON.stringify(text)}));
  if (line === undefined) return "not on the page";
  const main = document.querySelector("main");
  for (let a = line; a && a !== main; a = a.parentElement) {
    const style = getComputedStyle(a);
    const sides = ["Left", "Top", "Right", "Bottom"].map((side) => style["border" + side + "Width"] + " " + style["border" + side + "Color"]);
    if (sides.every((side) => side === sides[0] && !side.startsWith("0px")))
      return [style.backgroundColor, sides[0], style.borderTopLeftRadius, style.padding].join(", ");
  }
  return "no panel";
`);

/** The one look of an empty page, list or preview. */
export const EMPTY_LOOK =
  "rgb(255, 255, 255), 1px rgb(225, 220, 210), 6px, 32px 24px";

/**
 * The contrast axe couldn't decide, worked out for the elements at `targets`:
 * the text's colour on the solid colours behind it. `wrong` is what is under
 * 4.5 to 1 (3 to 1 for large text), and `undecided` what this can't work out
 * either: a picture, a gradient or opacity behind the text.
 */
export const contrastOf = (targets: readonly string[]): string =>
  inPage(`
  const parse = (value) => {
    const [r, g, b, a = 1] = (/^rgba?\\(([^)]+)\\)$/.exec(value)?.[1] ?? "").split(/[\\s,/]+/).map(Number);
    return [r, g, b, a].some((n) => n === undefined || Number.isNaN(n)) ? null : { rgb: [r, g, b], a };
  };
  const over = (top, bottom) => top.rgb.map((c, i) => c * top.a + bottom[i] * (1 - top.a));
  const light = (rgb) => {
    const [r, g, b] = rgb.map((c) => c / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const behind = (e) => {
    const layers = [];
    for (let a = e; a; a = a.parentElement) {
      const style = getComputedStyle(a);
      if (style.backgroundImage !== "none" || Number(style.opacity) !== 1 || style.filter !== "none" || style.mixBlendMode !== "normal") return null;
      const colour = parse(style.backgroundColor);
      if (colour === null) return null;
      layers.push(colour);
      if (colour.a === 1) break;
    }
    return layers.reverse().reduce((under, layer) => over(layer, under), [255, 255, 255]);
  };
  const wrong = [], undecided = [];
  for (const target of ${JSON.stringify(targets)}) {
    const e = document.querySelector(target);
    const style = e === null ? null : getComputedStyle(e);
    const colour = style === null ? null : parse(style.color);
    const under = e === null ? null : behind(e);
    if (colour === null || under === null) { undecided.push(target); continue; }
    const [high, low] = [light(over(colour, under)), light(under)].sort((a, b) => b - a);
    const ratio = (high + 0.05) / (low + 0.05);
    const size = parseFloat(style.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
    if (ratio < (large ? 3 : 4.5)) wrong.push(target + " is " + ratio.toFixed(2) + " to 1");
  }
  return { wrong, undecided };
`);

/** Where a keyboard walk starts: ahead of the page, or past its end. */
export const startWalk = (back: boolean): string =>
  inPage(`
  document.getElementById("audit-start")?.remove();
  const start = document.createElement("span");
  start.id = "audit-start";
  start.tabIndex = -1;
  document.body[${back ? '"append"' : '"prepend"'}](start);
  scrollTo(0, ${back ? "document.documentElement.scrollHeight" : "0"});
  start.focus({ preventScroll: true });
  window.auditWalk = { seen: new Set(), last: start };
`);

/** What Tab has reached, and whether a person could see it there. */
export interface Stop {
  /** What it is called, or "" when the focus has left the page. */
  readonly name: string;
  /** The same element as the last press: a time's parts, or a frame's links. */
  readonly again: boolean;
  /** Reached earlier in this walk: Tab has come round. */
  readonly seen: boolean;
  readonly frame: boolean;
  readonly wrong: readonly string[];
}

const NINE_POINTS = `
  /** How many of nine points across the element nothing covers. */
  const uncovered = (e) => {
    const { left, top, width, height } = e.getBoundingClientRect();
    // The browser brings a long text area's typing line into view, not all of it.
    const tall = e.tagName === "TEXTAREA" ? Math.min(height, 60) : height;
    const label = /^(checkbox|radio)$/.test(e.type) ? e.closest("label") : null;
    let points = 0;
    for (const x of [0.05, 0.5, 0.95]) {
      for (const y of [0.1, 0.5, 0.9]) {
        const at = document.elementFromPoint(left + width * x, top + tall * y);
        // Between the lines of a wrapped link, its own paragraph is on top.
        const own = at !== null && (e.contains(at) || label?.contains(at) === true || (e.tagName === "A" && at.contains(e) && getComputedStyle(at).position !== "sticky"));
        if (own) points += 1;
      }
    }
    return points;
  };
`;

/** Reads a `Stop` after a press of Tab. */
export const stop = (back: boolean): string =>
  inPage(`${NINE_POINTS}
  const e = document.activeElement;
  const walk = window.auditWalk;
  if (e === null || e === document.body || e.id === "audit-start")
    return { name: "", again: false, seen: false, frame: false, wrong: [] };
  const again = e === walk.last;
  const seen = !again && walk.seen.has(e);
  const wrong = [];
  const frame = e.tagName === "IFRAME";
  if (!again && !seen) {
    const style = getComputedStyle(e);
    // Backwards, Tab reaches a time field at its clock button, which has
    // Chrome's own ring inside it; forwards, the field has the app's.
    const clock = ${String(back)} && e.type === "time";
    if (!frame && !clock && (style.outlineStyle === "none" || parseFloat(style.outlineWidth) < 2)) wrong.push("no focus ring on " + named(e));
    if (!frame && uncovered(e) === 0) {
      const { top, bottom } = e.getBoundingClientRect();
      wrong.push("hidden: " + named(e) + ", at " + Math.round(top) + " to " + Math.round(bottom) + " of " + innerHeight);
    }
    const follows = Boolean(walk.last.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_${back ? "PRECEDING" : "FOLLOWING"});
    if (!follows) wrong.push("out of order: " + named(e));
  }
  walk.seen.add(e);
  walk.last = e;
  return { name: named(e), again, seen, frame, wrong };
`);

/** What a walk to the end of the page never reached. */
export const UNREACHED = inPage(`
  const { seen } = window.auditWalk;
  const reached = (e) =>
    seen.has(e) || (e.type === "radio" && [...seen].some((other) => other.type === "radio" && other.name === e.name && other.form === e.form));
  document.getElementById("audit-start")?.remove();
  return [...document.querySelectorAll("a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex], iframe")]
    .filter((e) => shown(e) && e.tabIndex >= 0 && !e.disabled && !reached(e))
    .map((e) => "never reached " + named(e));
`);

/** The focused element: its role and words, and whether it is in sight. */
export const FOCUSED = inPage(`${NINE_POINTS}
  const e = document.activeElement;
  if (e === null || e === document.body) return "nothing";
  const { top, bottom } = e.getBoundingClientRect();
  return (e.getAttribute("role") ?? e.tagName.toLowerCase()) + ": " + words(e.textContent || named(e)).slice(0, 160)
    + (uncovered(e) > 0 && bottom > 0 && top < innerHeight ? "" : " (out of sight, at " + Math.round(top) + " to " + Math.round(bottom) + " of " + innerHeight + ")");
`);

/** The line that says a form was saved, where it is on the screen now. */
export const SAVED_IN_SIGHT = inPage(`
  return [...document.querySelectorAll('main [role="status"]')].some((e) => {
    const { top, bottom } = e.getBoundingClientRect();
    return shown(e) && !unseen(e) && /^Saved as version \\d+\\./.test(words(e.textContent)) && top >= 0 && bottom <= innerHeight;
  });
`);
