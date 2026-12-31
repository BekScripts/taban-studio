// @vitest-environment jsdom
/**
 * The section catalog, rendered from the three fixture sites with stand-in
 * media. What it must show is read from the site file schema, so a section
 * type or layout added to the schema fails here until the catalog shows it.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { palettes, themes } from "@taban/site-types";
import type { PaletteId, SiteFile } from "@taban/site-types";
import { beforeAll, describe, expect, it } from "vitest";

import { renderCatalog } from "./index.ts";
import type { CatalogPage, CatalogSource } from "./index.ts";
import { fakeMediaResolver, fakeVideoResolver } from "./fake-media.ts";
import {
  fixtureSlugs,
  hiddenTextEscapingScroll,
  undefinedProperties,
  loadFixture,
} from "./testing.tsx";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const schema = JSON.parse(
  readFileSync(join(root, "contracts/site-file.schema.json"), "utf8"),
) as {
  readonly $defs: Readonly<
    Record<
      string,
      {
        readonly properties?: {
          readonly type?: { readonly const?: string };
          readonly layout?: { readonly enum?: readonly string[] };
        };
      }
    >
  >;
};

/** Every section type and its layouts, as the schema declares them. */
const declared = Object.values(schema.$defs).flatMap((definition) => {
  const type = definition.properties?.type?.const;
  const layouts = definition.properties?.layout?.enum;
  return type && layouts ? [{ type, layouts }] : [];
});
const THEME_IDS = Object.keys(themes);

/** The palettes the catalog shows a fixture in, as `renderCatalog` picks them. */
function palettesShown(name: string): PaletteId[] {
  const { id, palette } = loadFixture(name).theme;
  return (Object.keys(palettes) as PaletteId[])
    .filter((candidate) => candidate !== palette)
    .filter((candidate) => palettes[candidate].themes[id] !== undefined)
    .slice(0, 3);
}
const slug = (name: string): string => name.replaceAll("_", "-");

function sources(): CatalogSource[] {
  return fixtureSlugs().map((name) => {
    const site = loadFixture(name);
    return {
      slug: name,
      site,
      resolveMedia: fakeMediaResolver(site),
      resolveVideo: fakeVideoResolver(site),
    };
  });
}

let pages: CatalogPage[];
const docs = new Map<string, Document>();

beforeAll(async () => {
  pages = await renderCatalog(sources(), { year: 2026 });
  for (const page of pages) {
    docs.set(
      page.path,
      new DOMParser().parseFromString(page.html, "text/html"),
    );
  }
}, 30_000);

function doc(path: string): Document {
  const found = docs.get(path);
  if (found === undefined) throw new Error(`The catalog has no ${path}.`);
  return found;
}

describe("the catalog's pages", () => {
  it("are an index, a page per section type, a frame per sample and the full pages", () => {
    const paths = pages.map((page) => page.path);

    expect(declared).toHaveLength(16);
    expect(paths).toContain("index.html");
    expect(paths.filter((path) => path.startsWith("sections/")).sort()).toEqual(
      declared.map(({ type }) => `sections/${slug(type)}/index.html`).sort(),
    );
    // A frame per layout and theme, and per layout and motion setting.
    expect(paths.filter((path) => path.startsWith("frames/"))).toHaveLength(
      declared.flatMap(({ layouts }) => layouts).length *
        (THEME_IDS.length + 2),
    );
    expect(paths.filter((path) => path.startsWith("pages/")).sort()).toEqual(
      fixtureSlugs()
        .flatMap((name) => [
          ...THEME_IDS.map((id) => `pages/${name}/${id}/index.html`),
          `pages/${name}/motion-subtle/index.html`,
          `pages/${name}/motion-lively/index.html`,
          ...palettesShown(name).map(
            (palette) => `pages/${name}/palette-${palette}/index.html`,
          ),
        ])
        .sort(),
    );
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("shows each fixture's home page in three palettes made for its theme, without its overrides", () => {
    for (const name of fixtureSlugs()) {
      const own = loadFixture(name).theme;
      const shown = palettesShown(name);

      expect(shown).toHaveLength(3);
      for (const palette of shown) {
        expect(palette).not.toBe(own.palette);
        expect(palettes[palette].themes[own.id]).toBeDefined();
        const view = doc(`pages/${name}/palette-${palette}/index.html`);
        const scope = view.querySelector("[data-full-page]");
        expect(scope?.getAttribute("data-full-page")).toBe(
          `${name}/palette-${palette}`,
        );
        // The scope's properties are the palette's colours for this theme.
        const css = view.querySelector("style[data-theme]")?.textContent ?? "";
        expect(css).toContain(
          `--color-background:${palettes[palette].themes[own.id]?.colours.background ?? ""}`,
        );
      }
    }
  });

  it("have no script, no event handler, and ask not to be indexed", () => {
    for (const page of pages) {
      const parsed = doc(page.path);

      expect(page.html, page.path).not.toMatch(/<script|\son[a-z]+=/i);
      expect(parsed.querySelector("script"), page.path).toBeNull();
      expect(
        parsed.querySelector('meta[name="robots"]')?.getAttribute("content"),
        page.path,
      ).toBe("noindex");
    }
  });

  it("put <meta charset> first, within the first 200 bytes", () => {
    for (const page of pages) {
      expect(
        doc(page.path).head.firstElementChild?.getAttribute("charset"),
        page.path,
      ).toBe("utf-8");
      expect(Buffer.from(page.html).indexOf("<meta charSet=")).toBeLessThan(
        200,
      );
    }
  });

  it("lead somewhere from every link and frame", () => {
    const paths = new Set(pages.map((page) => page.path));
    let followed = 0;
    for (const page of pages.filter(
      (each) => !each.path.startsWith("pages/"),
    )) {
      for (const element of doc(page.path).querySelectorAll(
        ".cat a[href], .cat-frame iframe[src]",
      )) {
        const address =
          element.getAttribute("href") ?? element.getAttribute("src") ?? "";
        if (address.startsWith("#")) {
          expect(
            doc(page.path).getElementById(address.slice(1)),
            `${page.path}: ${address}`,
          ).not.toBeNull();
        } else {
          expect(paths, `${page.path}: ${address}`).toContain(
            address === "/" ? "index.html" : `${address.slice(1)}index.html`,
          );
        }
        followed += 1;
      }
    }
    expect(followed).toBeGreaterThan(100);
  });

  it("are the same on every run", async () => {
    expect(await renderCatalog(sources(), { year: 2026 })).toEqual(pages);
  }, 30_000);

  it("define every custom property they read", () => {
    for (const page of pages) {
      expect(undefinedProperties(doc(page.path)), page.path).toEqual([]);
    }
  });

  it("keep visually hidden text inside scroll containers", () => {
    for (const page of pages) {
      expect(hiddenTextEscapingScroll(doc(page.path)), page.path).toEqual([]);
    }
  });
});

describe("the index", () => {
  it("lists every section type and every full-page view, each with a link", () => {
    const links = [...doc("index.html").querySelectorAll("a")].map((link) =>
      link.getAttribute("href"),
    );

    for (const { type } of declared) {
      expect(links).toContain(`/sections/${slug(type)}/`);
    }
    for (const name of fixtureSlugs()) {
      for (const id of THEME_IDS) {
        expect(links).toContain(`/pages/${name}/${id}/`);
      }
    }
  });
});

describe.each(declared)("the $type page", ({ type, layouts }) => {
  const path = `sections/${slug(type)}/index.html`;

  it.each(
    layouts.flatMap((layout) => THEME_IDS.map((id) => [layout, id] as const)),
  )("shows the %s layout in the %s theme, labelled", (layout, id) => {
    const sample = doc(path).querySelector(
      `[data-sample="${type}/${layout}/${id}"]`,
    );
    const section = sample?.querySelector(".cat-scope > section");

    expect(sample?.querySelector(".cat-label")?.textContent).toContain(
      `${type} · ${layout} · ${id}`,
    );
    expect(section?.id).toBe(`${slug(type)}-${slug(layout)}-${id}`);
    // Drawn inside that theme's scope, whose properties the page defines.
    const scope = [...(section?.parentElement?.classList ?? [])].find((name) =>
      name.startsWith("cat-theme-"),
    );
    expect(scope).toContain(`cat-theme-${id}`);
    expect(doc(path).querySelector("style[data-theme]")?.textContent).toContain(
      `.${scope ?? ""}{--color-background:`,
    );
    // And alone in a frame, for the 375px view on wide screens.
    const frame = sample?.querySelector(".cat-frame iframe");
    expect(frame?.getAttribute("src")).toBe(
      `/frames/${slug(type)}/${slug(layout)}-${id}/`,
    );
    expect(frame?.getAttribute("title")).toBeTruthy();
    const framed = doc(`frames/${slug(type)}/${slug(layout)}-${id}/index.html`);
    expect(framed.body.classList.contains("cat-scope")).toBe(true);
    expect(framed.body.querySelector(":scope > section")?.outerHTML).toBe(
      section?.outerHTML,
    );
  });

  it("gives every sample its own ids", () => {
    const ids = [...doc(path).querySelectorAll("[id]")].map(({ id }) => id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it("has a way back and a link to each theme's samples", () => {
    const bar = doc(path).querySelector(".cat-bar");
    const links = [...(bar?.querySelectorAll("a") ?? [])].map((link) =>
      link.getAttribute("href"),
    );

    expect(links).toEqual(["/", ...THEME_IDS.map((id) => `#${id}`), "#motion"]);
  });

  it("shows each layout moving, subtle and lively, in a frame with room to scroll", () => {
    const frames = [
      ...doc(path).querySelectorAll("#motion ~ [data-sample] iframe"),
    ];
    expect(frames.length).toBeGreaterThanOrEqual(4);
    let moved = 0;
    for (const frame of frames) {
      const src = frame.getAttribute("src") ?? "";
      expect(src).toMatch(/-motion-(subtle|lively)\/$/);
      const motion = src.includes("subtle") ? "subtle" : "lively";
      const framed = doc(`${src.slice(1)}index.html`);
      expect(framed.querySelector(".cat-tail")).not.toBeNull();
      // A hero opens the page, so its blocks never move (a lively cover
      // hero's picture drifts instead), and a section drawn edge to edge
      // (a full-width band) has no content wrapper to move. Every other
      // section's content wrapper carries the setting.
      const wrapper = framed.querySelector(
        ".cat-scope > section > .max-w-content",
      );
      if (type !== "hero" && wrapper !== null) {
        expect(wrapper.classList.contains(`motion-${motion}`), src).toBe(true);
        moved += 1;
      }
    }
    // Every type but the hero has a layout that moves.
    expect(moved > 0).toBe(type !== "hero");
  });

  it("keeps its chrome apart: no label or bar is an ancestor of a sample", () => {
    expect(doc(path).querySelector(".cat .cat-scope")).toBeNull();
    expect(doc(path).body.className).toBe("");
  });

  it("draws the heading at its real level", () => {
    const heading = doc(path).querySelector(".cat-scope > section :is(h1, h2)");

    expect(heading?.tagName).toBe(type === "hero" ? "H1" : "H2");
  });
});

describe("a full-page view", () => {
  it.each(
    fixtureSlugs().flatMap((name) =>
      THEME_IDS.map((id) => [name, id] as const),
    ),
  )("of %s in %s holds the whole home page in that theme", (name, id) => {
    const parsed = doc(`pages/${name}/${id}/index.html`);
    const view = parsed.querySelector(`[data-full-page="${name}/${id}"]`);
    const home = loadFixture(name).pages.find((page) => page.slug === "");

    expect(view?.className).toContain(`cat-scope cat-theme-${id}`);
    expect([...(view?.children ?? [])].map((child) => child.tagName)).toEqual([
      "HEADER",
      "MAIN",
      "FOOTER",
    ]);
    expect(
      [...(view?.querySelectorAll("main > section") ?? [])].map(
        (section) => section.id,
      ),
    ).toEqual(home?.sections.map((section) => section.id));
    expect(view?.querySelector("footer")?.textContent).toContain("© 2026");
  });

  it("keeps a fixture's colour override in its own theme only", () => {
    const own = doc("pages/clovermint-lawn-co/clean/index.html");
    const other = doc("pages/clovermint-lawn-co/warm/index.html");

    expect(own.querySelector("style[data-theme]")?.textContent).toContain(
      "--color-primary:#1f6b3a;",
    );
    expect(other.querySelector("style[data-theme]")?.textContent).toContain(
      `--color-primary:${themes.warm.colours.primary};`,
    );
  });
});

/** The fixture sources with every section of the types given taken out. */
function sourcesWithout(types: readonly string[]): CatalogSource[] {
  return sources().map((source) => {
    const site = structuredClone(source.site);
    for (const page of site.pages) {
      page.sections = page.sections.filter(
        (section) => !types.includes(section.type),
      ) as SiteFile["pages"][number]["sections"];
    }
    return { ...source, site };
  });
}

describe("a section type no fixture has", () => {
  it("stops the catalog, naming the type", async () => {
    const without = sourcesWithout(["faq"]);

    await expect(renderCatalog(without)).rejects.toThrow(
      /no source site has a faq section/,
    );
  });

  it("names the first missing type in the schema's order, in its first layout", async () => {
    const without = sourcesWithout(["video", "faq"]);

    await expect(renderCatalog(without)).rejects.toThrow(
      new Error(
        "The catalog has no faq section in the accordion layout: no source site has a faq section. Add one to a fixture.",
      ),
    );
  });

  it("stops before any page is rendered: no image, video or font is asked for", async () => {
    let asked = 0;
    const without = sourcesWithout(["faq"]).map((source) => ({
      ...source,
      resolveMedia: (id: string) => {
        asked += 1;
        return source.resolveMedia(id);
      },
      resolveVideo: (id: string) => {
        asked += 1;
        return source.resolveVideo(id);
      },
    }));
    const resolveFont = (file: string): string => {
      asked += 1;
      return `/fonts/${file}`;
    };

    await expect(renderCatalog(without, { resolveFont })).rejects.toThrow(
      /no source site has a faq section/,
    );
    expect(asked).toBe(0);
  });
});
