/**
 * The section catalog: every section type in every layout and theme, and
 * each source site's home page in every theme, as a set of static pages for
 * judging design work on a phone.
 *
 * It draws sections with the same components, state and CSS build as
 * `renderPage`, so it cannot drift from real sites. What differs is the
 * document around them: several themes share one page, so each sample sits
 * in a scope that sets that theme's custom properties, where a site sets
 * them once on `:root`. The catalog's own chrome (bars, labels, links) has
 * a small fixed style of its own and is never an ancestor of a sample, so
 * nothing it sets is inherited by a section.
 */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  Motion,
  Page,
  PaletteId,
  Section,
  SiteFile,
  ThemeId,
} from "@taban/site-types";
import { palettes, themes } from "@taban/site-types";

import { RenderStateContext, SectionPositionContext } from "./context.tsx";
import type { MediaResolver, RenderState, VideoResolver } from "./context.tsx";
import { buildCss, classNamesIn } from "./css/build.ts";
import { fontCss } from "./fonts.ts";
import type { FontResolver } from "./fonts.ts";
import { LAYOUTS, MOST_LAYOUTS, withLayoutsShifted } from "./layouts.ts";
import { indexPlaceholders } from "./placeholders.ts";
import { PageSection } from "./sections.tsx";
import { PageBody } from "./shell/document.tsx";
import { themeCss } from "./theme.ts";
import { sectionTones } from "./tones.ts";

/** A complete site the catalog takes its content from, with its media. */
export interface CatalogSource {
  /** A short name for addresses and labels, such as the fixture's folder. */
  readonly slug: string;
  /** A site file with no placeholders: the catalog renders in publish mode. */
  readonly site: SiteFile;
  readonly resolveMedia: MediaResolver;
  readonly resolveVideo: VideoResolver;
}

export interface CatalogOptions {
  /** The footer's copyright year in full-page views. Defaults to this year. */
  readonly year?: number;
  /**
   * Where the caller put the font files. The catalog shows every theme, so
   * it needs every file in `FONT_FILES`. Without it, pages use the device's
   * own fonts.
   */
  readonly resolveFont?: FontResolver;
}

/** One catalog page: its path inside the output folder, and its HTML. */
export interface CatalogPage {
  readonly path: string;
  readonly html: string;
}

type SectionType = Section["type"];

const THEME_IDS = Object.keys(themes) as ThemeId[];
const SECTION_TYPES = Object.keys(LAYOUTS) as SectionType[];

/** What each section type is called in the catalog. */
const TITLES: Readonly<Record<SectionType, string>> = {
  hero: "Hero",
  highlights: "Highlights",
  services: "Services",
  about: "About",
  reviews: "Reviews",
  gallery: "Gallery",
  service_area_hours: "Service area and hours",
  cta_band: "Call to action band",
  quote_form: "Quote form",
  booking: "Booking",
  faq: "FAQ",
  location: "Location",
  price_list: "Price list",
  team: "Team",
  video: "Video",
  before_after: "Before and after",
};

/**
 * The catalog's own style. Fixed, not themed, and deliberately unlike any
 * theme (small monospace on slate), so chrome is never mistaken for a
 * section. `.cat-scope` repeats what the base styles give `<body>` on a
 * real page, for a sample's scope. The 375px frame shows only from 48rem
 * up; on a phone the page itself is the phone-width rendering.
 */
const CHROME_CSS = [
  ".cat{font:13px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#1f2933;background:#eef1f4;letter-spacing:0;font-weight:400}",
  ".cat a{color:#0b4f9c;text-decoration:underline;display:inline-flex;align-items:center;min-height:44px;min-width:44px}",
  ".cat-bar{display:flex;flex-wrap:wrap;align-items:center;gap:0 16px;padding:4px 12px;background:#1f2933;color:#fff}",
  ".cat-bar a{color:#fff}",
  ".cat-title{font:inherit;font-size:15px;font-weight:700;letter-spacing:0;padding:10px 0;margin-right:auto}",
  ".cat-group{padding:20px 12px 8px;font-size:15px;font-weight:700;border-top:4px solid #1f2933}",
  ".cat-lead{display:flex;align-items:flex-end;min-height:100vh;padding:12px;background:#eef1f4}",
  ".cat-tail{min-height:100vh;background:#eef1f4}",
  ".cat-label{padding:8px 12px;background:#d5dce4;border-top:1px solid #1f2933;border-bottom:1px solid #1f2933}",
  ".cat-list{padding:4px 12px 16px}",
  ".cat-list li{border-bottom:1px solid #d5dce4}",
  ".cat-list a{display:flex}",
  ".cat-note{padding:12px;max-width:60ch}",
  ".cat-frame{display:none}",
  "@media (min-width:48rem){.cat-frame{display:block;padding:12px}.cat-frame iframe{display:block;width:375px;height:640px;border:1px solid #1f2933;background:#fff}}",
  ".cat-scope{background-color:var(--color-background);color:var(--color-text);font-family:var(--font-body);font-size:var(--text-body);line-height:var(--line-height-body)}",
].join("");

/** The theme a catalog page has outside its samples. Chrome overrides it. */
const ROOT_THEME: ThemeId = "clean";

const THEME_SLOT = '<style data-theme=""></style>';
const CHROME_SLOT = '<style data-catalog=""></style>';
const CSS_SLOT = '<style data-css=""></style>';

/** A theme as a sample sees it: which scope class, and which CSS rule. */
interface Scope {
  readonly className: string;
  readonly css: string;
}

/**
 * The site in a theme. Its colour overrides are kept only in its own theme:
 * they were validated against that theme's backgrounds alone. Its motion is
 * left out, so the theme views hold still; the motion views set it.
 */
function inTheme(site: SiteFile, id: ThemeId): SiteFile {
  // Still, whatever the source's setting: the motion views add it back.
  const theme = site.theme.id === id ? { ...site.theme } : { id };
  delete theme.motion;
  return { ...site, theme };
}

function scopeFor(site: SiteFile): Scope {
  const {
    id,
    primary_colour: primary,
    accent_colour: accent,
    palette,
  } = site.theme;
  const className = ["cat-theme", id, palette, primary, accent]
    .filter((part) => part != null)
    .join("-")
    .replaceAll("#", "")
    .toLowerCase();
  return { className, css: themeCss(`.${className}`, id, site.theme) };
}

/**
 * The `@font-face` rules for every theme, set once per catalog build. A
 * catalog page shows several themes, and a browser only downloads the files
 * a page's text actually uses, so no file is preloaded.
 */
let fontRules = "";

/** A catalog document: the fixed head, then the body given. */
async function document(
  title: string,
  scopes: readonly Scope[],
  body: ReactNode,
  bodyClassName?: string,
): Promise<string> {
  const markup = renderToStaticMarkup(
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, viewport-fit=cover"
        />
        <meta name="robots" content="noindex" />
        <style data-theme="" />
        <style data-catalog="" />
        <title>{title}</title>
        <style data-css="" />
      </head>
      <body className={bodyClassName}>{body}</body>
    </html>,
  );
  // The library's base styles read the theme's properties on every element.
  // Outside a sample there is no scope, so the page itself takes a theme:
  // otherwise those rules would read properties nothing defines.
  const themeRules =
    fontRules +
    themeCss(":root", ROOT_THEME) +
    [...new Set(scopes.map((scope) => scope.css))].join("");
  const css = await buildCss(classNamesIn(markup));
  const html = markup
    .replace(THEME_SLOT, () => `<style data-theme="">${themeRules}</style>`)
    .replace(CHROME_SLOT, () => `<style data-catalog="">${CHROME_CSS}</style>`)
    .replace(CSS_SLOT, () => `<style data-css="">${css}</style>`);
  return `<!doctype html>${html}`;
}

function Bar({
  title,
  children,
}: {
  readonly title: string;
  readonly children?: ReactNode;
}): ReactNode {
  return (
    <div className="cat cat-bar">
      <h1 className="cat-title">{title}</h1>
      {children}
    </div>
  );
}

function ThemeLinks({
  href,
}: {
  readonly href: (id: ThemeId) => string;
}): ReactNode {
  return THEME_IDS.map((id) => (
    <a key={id} href={href(id)}>
      {id}
    </a>
  ));
}

/** Where a section type's sample comes from. */
interface Sample {
  readonly source: CatalogSource;
  /** The source's site, with this section in the layout wanted. */
  readonly site: SiteFile;
  readonly page: Page;
  readonly section: Section;
}

/**
 * The sample for a section type in a layout: from the first source that
 * uses that layout, or else the first that has the type at all, switched to
 * the layout with `withOtherLayouts`.
 *
 * @throws Error if no source has a section of this type, so a type added to
 *   the schema cannot be left out of the catalog unnoticed.
 */
function sampleFor(
  sources: readonly CatalogSource[],
  type: SectionType,
  layout: string,
): Sample {
  const candidates = sources.flatMap((source) =>
    [
      source.site,
      ...Array.from({ length: MOST_LAYOUTS - 1 }, (_, step) =>
        withLayoutsShifted(source.site, step + 1),
      ),
    ].flatMap((site) =>
      site.pages.flatMap((page) =>
        page.sections
          .filter(
            (section) =>
              section.type === type &&
              section.layout === layout &&
              section.hidden !== true,
          )
          .map((section) => ({ source, site, page, section })),
      ),
    ),
  );
  // Sources that use the layout as written come before switched copies.
  const native = candidates.find(({ site, source }) => site === source.site);
  const sample = native ?? candidates[0];
  if (sample === undefined) {
    throw new Error(
      `The catalog has no ${type} section in the ${layout} layout: no source site has a ${type} section. Add one to a fixture.`,
    );
  }
  return sample;
}

/**
 * Checks every section type has a sample in every layout, before anything
 * is rendered, so a missing type fails at once rather than after the pages
 * before it.
 *
 * @throws Error naming the first type in `SECTION_TYPES` order that no
 *   source has, as `sampleFor` does.
 */
function checkSamples(sources: readonly CatalogSource[]): void {
  for (const type of SECTION_TYPES) {
    for (const layout of LAYOUTS[type]) {
      sampleFor(sources, type, layout);
    }
  }
}

/** The sample's site in a theme, with the section given an id of its own. */
function themedSample(
  sample: Sample,
  id: ThemeId,
): { readonly state: RenderState; readonly section: Section } {
  const site = structuredClone(inTheme(sample.site, id));
  const page = site.pages.find(({ slug }) => slug === sample.page.slug);
  const section = page?.sections.find(
    (candidate) => candidate.id === sample.section.id,
  );
  if (page === undefined || section === undefined) {
    throw new Error(`The catalog lost the section ${sample.section.id}.`);
  }
  // Six samples of one section share a page: each needs its own id.
  section.id = `${section.type.replaceAll("_", "-")}-${section.layout.replaceAll("_", "-")}-${id}`;
  const state: RenderState = {
    site,
    page,
    context: {
      mode: "publish",
      resolveMedia: sample.source.resolveMedia,
      resolveVideo: sample.source.resolveVideo,
    },
    placeholders: indexPlaceholders(site),
  };
  return { state, section };
}

/**
 * One section, drawn by the library. A hero is drawn as a page's first
 * section, the only place it is used, so its heading has its real size;
 * every other section is drawn as a later one.
 */
function SectionSample({
  state,
  section,
}: {
  readonly state: RenderState;
  readonly section: Section;
}): ReactNode {
  return (
    <RenderStateContext value={state}>
      <SectionPositionContext
        value={{
          id: section.id,
          first: section.type === "hero",
          // The tone it has on the page it comes from.
          tone: sectionTones(state.page).get(section.id) ?? "background",
        }}
      >
        <PageSection section={section} />
      </SectionPositionContext>
    </RenderStateContext>
  );
}

const slugOf = (name: string): string => name.replaceAll("_", "-");
const sectionHref = (type: SectionType): string => `/sections/${slugOf(type)}/`;
const frameHref = (type: SectionType, layout: string, id: ThemeId): string =>
  `/frames/${slugOf(type)}/${slugOf(layout)}-${id}/`;
const pageHref = (slug: string, id: ThemeId): string => `/pages/${slug}/${id}/`;
/** The settings the catalog shows moving; `none` is every other view. */
const MOTIONS: readonly Exclude<Motion, "none">[] = ["subtle", "lively"];
const motionFrameHref = (
  type: SectionType,
  layout: string,
  motion: Motion,
): string => `/frames/${slugOf(type)}/${slugOf(layout)}-motion-${motion}/`;
const palettePageHref = (slug: string, palette: PaletteId): string =>
  `/pages/${slug}/palette-${palette}/`;
/** How many palettes the catalog shows each source in. */
const PALETTE_VIEWS = 3;

/**
 * The palettes a source's home page is shown in: the first few made for its
 * theme, other than its own.
 */
function paletteViews(source: CatalogSource): PaletteId[] {
  const { id, palette } = source.site.theme;
  return (Object.keys(palettes) as PaletteId[])
    .filter((candidate) => candidate !== palette)
    .filter((candidate) => palettes[candidate].themes[id] !== undefined)
    .slice(0, PALETTE_VIEWS);
}

const motionPageHref = (slug: string, motion: Motion): string =>
  `/pages/${slug}/motion-${motion}/`;
const fileOf = (href: string): string => `${href.slice(1)}index.html`;

/** A section type's page, and the 375px frame for each of its samples. */
async function sectionPages(
  sources: readonly CatalogSource[],
  type: SectionType,
): Promise<CatalogPage[]> {
  const pages: CatalogPage[] = [];
  const scopes: Scope[] = [];
  const groups: ReactNode[] = [];
  for (const id of THEME_IDS) {
    const samples: ReactNode[] = [];
    for (const layout of LAYOUTS[type]) {
      const sample = sampleFor(sources, type, layout);
      const { state, section } = themedSample(sample, id);
      const scope = scopeFor(state.site);
      scopes.push(scope);
      const label = `${type} · ${layout} · ${id}`;
      samples.push(
        <div key={layout} data-sample={`${type}/${layout}/${id}`}>
          <p className="cat cat-label">
            {label} <span>(from {sample.source.slug})</span>
          </p>
          <div className={`cat-scope ${scope.className}`}>
            <SectionSample state={state} section={section} />
          </div>
          <div className="cat cat-frame">
            <p>The same at 375px:</p>
            <iframe
              src={frameHref(type, layout, id)}
              title={`${label} at 375px`}
              loading="lazy"
            />
          </div>
        </div>,
      );
      pages.push({
        path: fileOf(frameHref(type, layout, id)),
        html: await document(
          label,
          [scope],
          <SectionSample state={state} section={section} />,
          `cat-scope ${scope.className}`,
        ),
      });
    }
    groups.push(
      <div key={id}>
        <h2 id={id} className="cat cat-group">
          {id}
        </h2>
        {samples}
      </div>,
    );
  }
  // Motion: each layout in its source's own theme, in a phone frame that
  // scrolls, with a screen of space above so the section is not the first
  // thing on the page (a first section never moves), and below so a hero
  // can be scrolled past.
  const moving: ReactNode[] = [];
  for (const layout of LAYOUTS[type]) {
    const sample = sampleFor(sources, type, layout);
    for (const motion of MOTIONS) {
      const { state, section } = themedSample(sample, sample.site.theme.id);
      state.site.theme = { ...state.site.theme, motion };
      const scope = scopeFor(state.site);
      const label = `${type} · ${layout} · motion ${motion}`;
      const href = motionFrameHref(type, layout, motion);
      moving.push(
        <div
          key={`${layout}-${motion}`}
          data-sample={`${type}/${layout}/motion-${motion}`}
        >
          <p className="cat cat-label">
            {label} <span>(from {sample.source.slug})</span>{" "}
            <a href={href}>Open it full screen</a>
          </p>
          <div className="cat cat-frame">
            <p>At 375px, scroll inside the frame:</p>
            <iframe src={href} title={`${label} at 375px`} loading="lazy" />
          </div>
        </div>,
      );
      pages.push({
        path: fileOf(href),
        html: await document(
          label,
          [scope],
          <>
            {section.type === "hero" ? null : (
              <div className="cat cat-lead">
                Scroll down: the section eases in.
              </div>
            )}
            <SectionSample state={state} section={section} />
            <div className="cat cat-tail" />
          </>,
          `cat-scope ${scope.className}`,
        ),
      });
    }
  }
  groups.push(
    <div key="motion">
      <h2 id="motion" className="cat cat-group">
        motion
      </h2>
      {moving}
    </div>,
  );
  pages.unshift({
    path: fileOf(sectionHref(type)),
    html: await document(
      `${TITLES[type]} · Section catalog`,
      scopes,
      <>
        <Bar title={TITLES[type]}>
          <a href="/">All sections</a>
          <ThemeLinks href={(id) => `#${id}`} />
          <a href="#motion">motion</a>
        </Bar>
        {groups}
      </>,
    ),
  });
  return pages;
}

/**
 * A source's home page in each theme, whole: header, sections and footer.
 * Then in its own theme with each motion setting, as it moves on a site.
 */
async function fullPages(
  source: CatalogSource,
  year: number,
): Promise<CatalogPage[]> {
  const pages: CatalogPage[] = [];
  const views: { id: ThemeId; motion?: Motion; palette?: PaletteId }[] = [
    ...THEME_IDS.map((id) => ({ id })),
    ...MOTIONS.map((motion) => ({ id: source.site.theme.id, motion })),
    ...paletteViews(source).map((palette) => ({
      id: source.site.theme.id,
      palette,
    })),
  ];
  for (const { id, motion, palette } of views) {
    const themed = inTheme(source.site, id);
    // A palette view shows the palette as made: a brand colour override was
    // only checked against the site's own palette, so it is left out.
    const site =
      palette !== undefined
        ? { ...themed, theme: { id, palette } }
        : motion === undefined
          ? themed
          : { ...themed, theme: { ...themed.theme, motion } };
    const page = site.pages.find(({ slug }) => slug === "");
    if (page === undefined) {
      throw new Error(`The catalog source ${source.slug} has no home page.`);
    }
    const state: RenderState = {
      site,
      page,
      context: {
        mode: "publish",
        resolveMedia: source.resolveMedia,
        resolveVideo: source.resolveVideo,
        year,
      },
      placeholders: indexPlaceholders(site),
    };
    const scope = scopeFor(site);
    const name =
      palette !== undefined
        ? `${id}, ${palette} palette`
        : motion === undefined
          ? id
          : `motion ${motion}`;
    const view =
      palette !== undefined
        ? `palette-${palette}`
        : motion === undefined
          ? id
          : `motion-${motion}`;
    pages.push({
      path: fileOf(
        palette !== undefined
          ? palettePageHref(source.slug, palette)
          : motion === undefined
            ? pageHref(source.slug, id)
            : motionPageHref(source.slug, motion),
      ),
      html: await document(
        `${site.business.name} in ${name} · Section catalog`,
        [scope],
        <>
          <Bar title={`${site.business.name} · ${name}`}>
            <a href="/">All sections</a>
            <ThemeLinks href={(other) => pageHref(source.slug, other)} />
          </Bar>
          <div
            className={`cat-scope ${scope.className}`}
            data-full-page={`${source.slug}/${view}`}
          >
            <RenderStateContext value={state}>
              <PageBody />
            </RenderStateContext>
          </div>
        </>,
      ),
    });
  }
  return pages;
}

function index(sources: readonly CatalogSource[]): Promise<string> {
  return document(
    "Section catalog",
    [],
    <>
      <Bar title="Section catalog" />
      <p className="cat cat-note">
        Every section type in both layouts and all {THEME_IDS.length} themes,
        drawn by the section library from the fixture sites.
      </p>
      <h2 className="cat cat-group">Sections</h2>
      <ul className="cat cat-list">
        {SECTION_TYPES.map((type) => (
          <li key={type}>
            <a href={sectionHref(type)}>
              {TITLES[type]} ({LAYOUTS[type].join(", ")})
            </a>
          </li>
        ))}
      </ul>
      <h2 className="cat cat-group">Whole home pages</h2>
      <ul className="cat cat-list">
        {sources.flatMap((source) =>
          THEME_IDS.map((id) => (
            <li key={`${source.slug}-${id}`}>
              <a href={pageHref(source.slug, id)}>
                {source.site.business.name} in {id}
                {source.site.theme.id === id ? " (its own theme)" : ""}
              </a>
            </li>
          )),
        )}
      </ul>
      <h2 className="cat cat-group">Whole home pages, in palettes</h2>
      <ul className="cat cat-list">
        {sources.flatMap((source) =>
          paletteViews(source).map((palette) => (
            <li key={`${source.slug}-${palette}`}>
              <a href={palettePageHref(source.slug, palette)}>
                {source.site.business.name} in the {palette} palette
              </a>
            </li>
          )),
        )}
      </ul>
      <h2 className="cat cat-group">Whole home pages, moving</h2>
      <ul className="cat cat-list">
        {sources.flatMap((source) =>
          MOTIONS.map((motion) => (
            <li key={`${source.slug}-${motion}`}>
              <a href={motionPageHref(source.slug, motion)}>
                {source.site.business.name} with {motion} motion
              </a>
            </li>
          )),
        )}
      </ul>
    </>,
  );
}

/**
 * Renders the section catalog.
 *
 * - `index.html`: the ten section types and the full-page views.
 * - `sections/<type>/index.html`: every layout of the type in every theme,
 *   each labelled, at the width of the screen.
 * - `frames/<type>/<layout>-<theme>/index.html`: one sample alone, which
 *   the type's page shows in a 375px frame on wide screens.
 * - `pages/<source>/<theme>/index.html`: a source's home page in a theme.
 * - `pages/<source>/palette-<id>/index.html`: a source's home page in a
 *   palette made for its theme (ADR 0017), without its brand overrides.
 * - `frames/<type>/<layout>-motion-<setting>/index.html` and
 *   `pages/<source>/motion-<setting>/index.html`: the same with `subtle` and
 *   `lively` motion, in the source's own theme, with room to scroll.
 *
 * Every page is static, has no script, and asks not to be indexed. The same
 * sources give the same pages.
 *
 * @param sources - Complete sites, in the order of preference for samples.
 * @throws Error if no source has a section of some type in the schema,
 *   before any page is rendered.
 * @throws UnpublishablePlaceholderError if a source holds a placeholder.
 */
export async function renderCatalog(
  sources: readonly CatalogSource[],
  options: CatalogOptions = {},
): Promise<CatalogPage[]> {
  checkSamples(sources);
  const year = options.year ?? new Date().getFullYear();
  fontRules =
    options.resolveFont === undefined
      ? ""
      : fontCss(THEME_IDS, options.resolveFont);
  const pages: CatalogPage[] = [
    { path: "index.html", html: await index(sources) },
  ];
  for (const type of SECTION_TYPES) {
    pages.push(...(await sectionPages(sources, type)));
  }
  for (const source of sources) {
    pages.push(...(await fullPages(source, year)));
  }
  return pages;
}
