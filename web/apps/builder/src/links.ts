/**
 * The link check: every address a build's pages name, checked against the
 * files the build is about to write. Nothing is fetched: an address that
 * leaves the site is only checked to be `https:`, `tel:` or `mailto:`.
 *
 * A publish build with any broken link is refused (`link.broken`); a preview
 * lists the same problems as notes. The HTML is the section library's own,
 * so a small tokenizer reads it: tags and their attributes, skipping
 * comments and the text of scripts and styles (whose `url()`s are read).
 */
import type { RenderMode } from "@taban/sections";
import type { SiteFile } from "@taban/site-types";

import type { BuildReason } from "./errors.ts";
import type { OutputFile } from "./media.ts";

/** An address a page names, and the attribute (or CSS) it is in. */
export interface Address {
  /** `href`, `src`, `srcset`, `poster`, `content` (a meta tag) or `url()`. */
  readonly attribute: string;
  readonly value: string;
}

/** What a page holds that the link check reads. */
export interface PageScan {
  /** Every address, in document order, including those in a frame's `srcdoc`. */
  readonly addresses: readonly Address[];
  /** Every `id` on the page. */
  readonly ids: ReadonlySet<string>;
}

/** Attributes that hold one address a visitor follows. */
const LINK_ATTRIBUTES = new Set(["href"]);
/** Attributes that hold one address the page loads. */
const SOURCE_ATTRIBUTES = new Set(["src", "poster"]);
/** Attributes that hold a list of image candidates. */
const SET_ATTRIBUTES = new Set(["srcset", "imagesrcset"]);
/** Meta tags whose `content` is an address in the site. */
export const META_ADDRESSES = new Set(["og:url", "og:image", "twitter:image"]);
/** Elements whose content is text, not markup. */
const RAW_TEXT = new Set(["script", "style", "textarea", "title"]);

const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi;
const SCHEME = /^([a-z][a-z0-9+.-]*):/i;
const NAMED: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/** The text with character references decoded: `&amp;`, `&#39;`, `&#x27;`. */
function decode(text: string): string {
  return text.replace(
    /&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi,
    (whole, name: string) => {
      if (name.startsWith("#")) {
        const code =
          name[1] === "x" || name[1] === "X"
            ? Number.parseInt(name.slice(2), 16)
            : Number.parseInt(name.slice(1), 10);
        return code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : whole;
      }
      return NAMED[name.toLowerCase()] ?? whole;
    },
  );
}

/** The image candidates' addresses in a `srcset`, as the HTML standard splits it. */
export function srcsetAddresses(value: string): string[] {
  const found: string[] = [];
  let position = 0;
  while (position < value.length) {
    while (position < value.length && /[\s,]/.test(value[position] ?? "")) {
      position += 1;
    }
    if (position >= value.length) break;
    const start = position;
    while (position < value.length && !/\s/.test(value[position] ?? "")) {
      position += 1;
    }
    const address = value.slice(start, position);
    if (address.endsWith(",")) {
      found.push(address.replace(/,+$/, ""));
      continue;
    }
    found.push(address);
    // Skip the descriptors, up to the next candidate.
    while (position < value.length && value[position] !== ",") position += 1;
  }
  return found;
}

/** The addresses in CSS: each `url()`. */
export function cssAddresses(css: string): Address[] {
  return [...css.matchAll(CSS_URL)].map((match) => ({
    attribute: "url()",
    value: match[1] ?? match[2] ?? match[3] ?? "",
  }));
}

/** Reads one start tag's attributes from `position`, just past its name. */
function readAttributes(
  html: string,
  start: number,
): { readonly attributes: Map<string, string>; readonly end: number } {
  const attributes = new Map<string, string>();
  let position = start;
  for (;;) {
    while (position < html.length && /[\s/]/.test(html[position] ?? "")) {
      position += 1;
    }
    if (position >= html.length || html[position] === ">") {
      return { attributes, end: position + 1 };
    }
    const nameStart = position;
    while (position < html.length && !/[\s/>=]/.test(html[position] ?? "")) {
      position += 1;
    }
    const name = html.slice(nameStart, position).toLowerCase();
    while (position < html.length && /\s/.test(html[position] ?? "")) {
      position += 1;
    }
    let value = "";
    if (html[position] === "=") {
      position += 1;
      while (position < html.length && /\s/.test(html[position] ?? "")) {
        position += 1;
      }
      const quote = html[position];
      if (quote === '"' || quote === "'") {
        const close = html.indexOf(quote, position + 1);
        const end = close === -1 ? html.length : close;
        value = html.slice(position + 1, end);
        position = end + 1;
      } else {
        const valueStart = position;
        while (position < html.length && !/[\s>]/.test(html[position] ?? "")) {
          position += 1;
        }
        value = html.slice(valueStart, position);
      }
    }
    if (!attributes.has(name)) attributes.set(name, decode(value));
  }
}

function tagAddresses(
  tag: string,
  attributes: ReadonlyMap<string, string>,
): Address[] {
  const found: Address[] = [];
  for (const [name, value] of attributes) {
    if (LINK_ATTRIBUTES.has(name) || SOURCE_ATTRIBUTES.has(name)) {
      found.push({ attribute: name, value });
    } else if (SET_ATTRIBUTES.has(name)) {
      for (const address of srcsetAddresses(value)) {
        found.push({ attribute: name, value: address });
      }
    } else if (name === "style") {
      found.push(...cssAddresses(value));
    } else if (name === "srcdoc") {
      found.push(...scanPage(value).addresses);
    }
  }
  if (tag === "meta") {
    const property = attributes.get("property") ?? attributes.get("name");
    const content = attributes.get("content");
    if (property !== undefined && META_ADDRESSES.has(property.toLowerCase())) {
      found.push({ attribute: "content", value: content ?? "" });
    }
  }
  return found;
}

/**
 * Reads a page's addresses and ids.
 *
 * @param html - A page as the section library renders it.
 */
export function scanPage(html: string): PageScan {
  const addresses: Address[] = [];
  const ids = new Set<string>();
  let position = 0;
  for (;;) {
    const open = html.indexOf("<", position);
    if (open === -1) break;
    if (html.startsWith("<!--", open)) {
      const close = html.indexOf("-->", open + 4);
      position = close === -1 ? html.length : close + 3;
      continue;
    }
    const name = /^<([a-zA-Z][a-zA-Z0-9-]*)/.exec(html.slice(open, open + 64));
    if (name?.[1] === undefined) {
      // An end tag, a doctype, or a "<" in text.
      const close = html.indexOf(">", open + 1);
      position = /^<[/!?]/.test(html.slice(open, open + 2))
        ? close === -1
          ? html.length
          : close + 1
        : open + 1;
      continue;
    }
    const tag = name[1].toLowerCase();
    const { attributes, end } = readAttributes(html, open + name[0].length);
    position = end;
    const id = attributes.get("id");
    if (id !== undefined) ids.add(id);
    addresses.push(...tagAddresses(tag, attributes));
    if (RAW_TEXT.has(tag)) {
      const close = html.toLowerCase().indexOf(`</${tag}`, position);
      const text = html.slice(position, close === -1 ? html.length : close);
      if (tag === "style") addresses.push(...cssAddresses(text));
      position = close === -1 ? html.length : close;
    }
  }
  return { addresses, ids };
}

export interface CheckLinksOptions {
  /** The validated site file the pages were rendered from. */
  readonly site: SiteFile;
  /** A preview allows a `data:` image, which a stand-in may be. */
  readonly mode: RenderMode;
  /** The site's address: an `https:` address on it is a link inside the site. */
  readonly baseUrl: string | null;
}

/** Where a page's address resolves when it has no scheme of its own. */
const INSIDE = "https://site.invalid";

/** A page's file inside the output folder, and its path on the site. */
function pagePath(file: string): string {
  return file === "index.html" ? "/" : `/${file.replace(/index\.html$/, "")}`;
}

/** Joins page paths for a message: "/", "/ and /contact/", "/, /a/ and /b/". */
function listed(paths: readonly string[]): string {
  if (paths.length <= 1) return paths.join("");
  return `${paths.slice(0, -1).join(", ")} and ${paths.at(-1) ?? ""}`;
}

interface Context {
  readonly page: string;
  readonly mode: RenderMode;
  readonly base: URL | null;
  readonly files: ReadonlySet<string>;
  readonly ids: ReadonlyMap<string, ReadonlySet<string>>;
}

/** What is wrong with one address, or null when it leads somewhere real. */
function problemWith(address: Address, context: Context): string | null {
  const value = address.value.trim();
  if (value === "") return "is empty";
  if (value.startsWith("//")) {
    return "has no scheme of its own: write it with https:";
  }
  const scheme = SCHEME.exec(value)?.[1]?.toLowerCase();
  let inside: URL;
  if (scheme === undefined) {
    try {
      inside = new URL(value, `${INSIDE}${context.page}`);
    } catch {
      return "is not an address";
    }
  } else if (scheme === "https") {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return "is not an address";
    }
    // Another site's https: address is not fetched: it is only allowed.
    if (url.origin !== context.base?.origin) return null;
    inside = new URL(`${url.pathname}${url.search}${url.hash}`, INSIDE);
  } else if (scheme === "http") {
    return "is an http: address: use https:";
  } else if (scheme === "tel" || scheme === "mailto") {
    return address.attribute === "href"
      ? null
      : `is a ${scheme}: address where the page loads a file`;
  } else if (scheme === "data") {
    const type = value.slice(5).split(/[;,]/)[0]?.toLowerCase() ?? "";
    const loaded = address.attribute !== "href";
    return context.mode === "preview" && loaded && type.startsWith("image/")
      ? null
      : "is a data: address, allowed only for a preview's stand-in images";
  } else {
    return `uses "${scheme}:", which a published site never links to`;
  }
  return problemInside(inside, context);
}

function problemInside(url: URL, context: Context): string | null {
  let path: string;
  let fragment: string;
  try {
    path = decodeURIComponent(url.pathname).replace(/^\//, "");
    fragment = decodeURIComponent(url.hash.slice(1));
  } catch {
    return "is not an address";
  }
  let file = path === "" || path.endsWith("/") ? `${path}index.html` : path;
  if (!context.files.has(file) && context.files.has(`${file}/index.html`)) {
    file = `${file}/index.html`;
  }
  if (!context.files.has(file)) {
    return `leads to no file in the build (${file})`;
  }
  if (fragment !== "" && file.endsWith(".html")) {
    if (!(context.ids.get(file)?.has(fragment) ?? false)) {
      return pagePath(file) === context.page
        ? `names "#${fragment}", but no element on its own page has that id`
        : `names "#${fragment}", but no element on ${pagePath(file)} has that id`;
    }
  }
  return null;
}

/**
 * Checks every address on every page a build is about to write.
 *
 * An address inside the site (a path, or an `https:` address on the base
 * URL) must lead to a file the build writes, and its `#fragment` to an `id`
 * on that page. One that leaves the site must be `https:` in any attribute,
 * or `tel:` or `mailto:` in an `href`. A `data:` address is allowed only in
 * a preview, only for an image, and never in an `href`. Nothing is fetched.
 *
 * @param files - Every file the build will write.
 * @returns One `link.broken` reason per broken address, located at the
 *   first page (in the site file's order) that names it; its message names
 *   every page that does. Empty when every link leads somewhere real.
 */
export function checkLinks(
  files: readonly OutputFile[],
  options: CheckLinksOptions,
): BuildReason[] {
  const decoder = new TextDecoder();
  const scans = new Map<string, PageScan>();
  for (const file of files) {
    if (file.path.endsWith(".html")) {
      scans.set(file.path, scanPage(decoder.decode(file.bytes)));
    }
  }
  const context = {
    mode: options.mode,
    base: options.baseUrl === null ? null : new URL(options.baseUrl),
    files: new Set(files.map((file) => file.path)),
    ids: new Map([...scans].map(([path, scan]) => [path, scan.ids])),
  };
  const order = options.site.pages.map((page) =>
    page.slug === "" ? "index.html" : `${page.slug}/index.html`,
  );
  const pageFiles = [
    ...order.filter((file) => scans.has(file)),
    ...[...scans.keys()].filter((file) => !order.includes(file)).sort(),
  ];

  // One reason per address and problem: a nav link to a missing page is on
  // every page, but it is one thing to fix.
  const broken = new Map<
    string,
    { value: string; problem: string; pages: string[]; location?: string }
  >();
  for (const file of pageFiles) {
    const page = pagePath(file);
    const index = order.indexOf(file);
    for (const address of scans.get(file)?.addresses ?? []) {
      const problem = problemWith(address, { ...context, page });
      if (problem === null) continue;
      const key = JSON.stringify([address.value, problem]);
      const known = broken.get(key);
      if (known === undefined) {
        broken.set(key, {
          value: address.value,
          problem,
          pages: [page],
          ...(index !== -1 && { location: `pages[${String(index)}]` }),
        });
      } else if (!known.pages.includes(page)) {
        known.pages.push(page);
      }
    }
  }
  return [...broken.values()].map((found) => ({
    code: "link.broken",
    message: `The address "${found.value}" on ${listed(found.pages)} ${found.problem}.`,
    ...(found.location !== undefined && { location: found.location }),
  }));
}
