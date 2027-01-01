/**
 * Section layouts in a real browser, which jsdom cannot give (#139, #142):
 *
 * - service tiles on phones: in every theme, with the theme's own fonts, no
 *   word is cut or leaves its tile, a tile alone in its row fills it, and
 *   nothing scrolls sideways;
 * - team grids on phones: in every theme, no word of a name or a role is cut
 *   or leaves its card, every card and photo is the same size, and short
 *   names stay two to a row;
 * - the hours section: no empty second column when there are no areas.
 *
 * Run by `make check-reflow` (`vitest.browser.config.ts`), never by
 * `make check`. Pages come from the fictional fixtures, are written with the
 * fonts to a temporary folder and opened over `file:`, with stand-in media as
 * `data:` images. Any request to another host fails the test.
 */
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import {
  CHROME_CANDIDATES,
  Tab,
  closeChrome,
  findChrome,
  launchChrome,
} from "@taban/headless-chrome";
import type { ChromeProcess } from "@taban/headless-chrome";
import type {
  Section,
  ServicesSection,
  SiteFile,
  TeamSection,
} from "@taban/site-types";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { FONT_FILES, fontFilePath } from "../src/fonts.ts";
import { renderPage, standInMedia } from "../src/index.ts";
import { THEME_IDS, inTheme, loadFixture } from "../src/testing.tsx";

const PHONES = [320, 375] as const;
const SHORT = "Made safe on the first visit.";
/** Longer than a full row on a phone, in every theme. */
const ENDLESS = "Donaudampfschifffahrtsgesellschaftskapitaen";

/** The fixture's first section of a type, on the page given if any, and its page. */
function find<T extends Section["type"]>(
  site: SiteFile,
  type: T,
  page?: string,
): {
  readonly slug: string;
  readonly section: Extract<Section, { type: T }>;
} {
  for (const { slug, sections } of site.pages) {
    if (page !== undefined && slug !== page) continue;
    const section = sections.find((candidate) => candidate.type === type);
    if (section !== undefined) {
      return { slug, section: section as Extract<Section, { type: T }> };
    }
  }
  throw new Error(`The fixture has no ${type} section.`);
}

/**
 * Copperlark's home page: its hero, if wanted, then services as tiles, made
 * from the five names on its services page ("Emergency leak repair" first).
 */
function tilesSite(
  items: (names: readonly string[]) => readonly object[],
  hero = true,
): SiteFile {
  const site = loadFixture("copperlark-plumbing");
  const { section } = find(site, "services", "services");
  const names = section.items.flatMap(({ name }) =>
    typeof name === "string" ? [name] : [],
  );
  const services = {
    ...section,
    id: "services",
    layout: "tiles",
    items: items(names),
  } as unknown as ServicesSection;
  site.pages[0].sections = hero
    ? [find(site, "hero").section, services]
    : [services];
  return site;
}

const short = (names: readonly string[]) =>
  names.map((name) => ({ name, description: SHORT }));

const needs = (note: string) => ({ placeholder: true, note });

/** The sites whose every word must stay whole. */
const WHOLE: readonly (readonly [string, SiteFile])[] = [
  ["Copperlark's services as tiles", tilesSite(short)],
  ["Lumenpetal's own tiles", loadFixture("lumenpetal-nail-studio")],
  ["Ironquill's own tiles", loadFixture("ironquill-barbers")],
  ["tiles in the page's first section", tilesSite(short, false)],
  [
    "tiles whose descriptions are still to be written",
    tilesSite((names) =>
      names.map((name) => ({ name, description: needs("a description") })),
    ),
  ],
  [
    "tiles with a long word in the description",
    tilesSite(() => [
      { name: "Cut", description: "Consultation, reupholstering." },
      { name: "Trim", description: "Short." },
    ]),
  ],
];

interface Tiles {
  readonly clientWidth: number;
  readonly scrollWidth: number;
  /** Words measured, those on more than one line, those outside their tile. */
  readonly words: number;
  readonly cut: readonly string[];
  readonly outside: readonly string[];
  /** The list's width and gap, and each row's tile widths, top to bottom. */
  readonly list: number;
  readonly gap: number;
  readonly rows: readonly (readonly number[])[];
  /** Whether every font the tiles' names and descriptions ask for loaded. */
  readonly fontsLoaded: boolean;
}

const MEASURE_TILES = `document.fonts.ready.then(() => {
  const cut = [], outside = [], rows = new Map();
  let words = 0;
  for (const tile of document.querySelectorAll("#services .tile")) {
    const box = tile.getBoundingClientRect();
    const style = getComputedStyle(tile);
    const left = box.left + parseFloat(style.paddingLeft) - 0.5;
    const right = box.right - parseFloat(style.paddingRight) + 0.5;
    const top = Math.round(box.top);
    rows.set(top, [...(rows.get(top) ?? []), box.width]);
    const texts = document.createTreeWalker(tile, NodeFilter.SHOW_TEXT);
    for (let node = texts.nextNode(); node; node = texts.nextNode()) {
      // A break after a hyphen is a proper one.
      for (const match of node.data.matchAll(/[^\\s-]+/g)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const boxes = [...range.getClientRects()].filter((rect) => rect.width > 0);
        if (boxes.length === 0) continue;
        words += 1;
        if (new Set(boxes.map((rect) => Math.round(rect.top))).size > 1) cut.push(match[0]);
        if (boxes.some((rect) => rect.left < left || rect.right > right)) outside.push(match[0]);
      }
    }
  }
  const families = [...document.querySelectorAll("#services .tile :is(h2, h3, p)")]
    .map((element) => getComputedStyle(element).fontFamily.split(",")[0].replaceAll('"', ""));
  const loaded = new Set([...document.fonts].filter((face) => face.status === "loaded").map((face) => face.family.replaceAll('"', "")));
  return JSON.stringify({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    words, cut, outside,
    list: document.querySelector("#services .tiles").getBoundingClientRect().width,
    gap: parseFloat(getComputedStyle(document.querySelector("#services .tiles")).columnGap),
    rows: [...rows.values()],
    fontsLoaded: families.length > 0 && families.every((family) => loaded.has(family)),
  });
})`;

interface Hours {
  /** The content width's left and right edges, without its padding. */
  readonly content: readonly [number, number];
  /** The left and right edges of each block: the areas, the hours. */
  readonly blocks: readonly (readonly [number, number])[];
}

const MEASURE_HOURS = (id: string) => `(() => {
  const content = document.querySelector("#" + ${JSON.stringify(id)} + " > div");
  const box = content.getBoundingClientRect();
  const style = getComputedStyle(content);
  const blocks = [...content.querySelectorAll(".flex.items-center > :is(h2, h3)")].map((heading) => {
    const block = heading.parentElement.parentElement.getBoundingClientRect();
    return [block.left, block.right];
  });
  return JSON.stringify({
    content: [box.left + parseFloat(style.paddingLeft), box.right - parseFloat(style.paddingRight)],
    blocks,
  });
})()`;

/** A port nothing on this computer is listening on, for DevTools. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}

let chrome: ChromeProcess | undefined;
let tab: Tab | undefined;
let folder = "";

beforeAll(async () => {
  const path = findChrome();
  if (path === undefined) {
    throw new Error(
      `The section layouts' browser check needs Chrome or Chromium, and found none at: ${CHROME_CANDIDATES.join(", ")}.`,
    );
  }
  folder = await mkdtemp(join(tmpdir(), "taban-section-layout-"));
  for (const file of FONT_FILES) {
    await copyFile(fontFilePath(file), join(folder, `${file}.woff2`));
  }
  const port = await freePort();
  chrome = await launchChrome(path, port, {
    profilePrefix: "taban-section-layout-chrome-",
  });
  tab = await Tab.open(port);
});

afterAll(async () => {
  tab?.close();
  if (chrome !== undefined) await closeChrome(chrome);
  if (folder !== "") await rm(folder, { recursive: true, force: true });
});

/** Opens a page, still, and measures it at each width. */
async function measure<T>(
  site: SiteFile,
  slug: string,
  widths: readonly number[],
  expression: string,
): Promise<T[]> {
  if (tab === undefined) throw new Error("Chrome did not start.");
  const still: SiteFile = { ...site, theme: { ...site.theme, motion: "none" } };
  const html = await renderPage(still, slug, {
    mode: "preview",
    ...standInMedia(still),
    resolveFont: (file) => `${file}.woff2`,
    year: 2026,
  });
  const file = join(folder, "page.html");
  await writeFile(file, html);
  tab.takeRequests();
  const results: T[] = [];
  for (const width of widths) {
    await tab.send("Emulation.setDeviceMetricsOverride", {
      width,
      height: 800,
      deviceScaleFactor: 1,
      mobile: width < 768,
    });
    if (width === widths[0]) await tab.navigate(pathToFileURL(file).href);
    results.push(JSON.parse(String(await tab.evaluate(expression))) as T);
  }
  const elsewhere = tab
    .takeRequests()
    .filter((url) => !url.startsWith("file:") && !url.startsWith("data:"));
  expect(elsewhere).toEqual([]);
  return results;
}

const tilesAt = (site: SiteFile, widths: readonly number[]) =>
  measure<Tiles>(site, site.pages[0].slug, widths, MEASURE_TILES);

describe.each(THEME_IDS)("service tiles on phones in %s", (theme) => {
  it.each(WHOLE)("%s: no word is cut or leaves its tile", async (_, site) => {
    const pages = await tilesAt(inTheme(site, theme), PHONES);

    for (const [index, page] of pages.entries()) {
      const at = `at ${String(PHONES[index])}px`;
      expect(page.clientWidth, at).toBe(PHONES[index]);
      expect(page.fontsLoaded, at).toBe(true);
      expect(page.words, at).toBeGreaterThanOrEqual(4);
      expect(page.cut, at).toEqual([]);
      expect(page.outside, at).toEqual([]);
      expect(page.scrollWidth, at).toBe(page.clientWidth);
      for (const row of page.rows) {
        const gaps = (row.length - 1) * page.gap;
        const filled = row.reduce((sum, width) => sum + width, 0);
        // One tile fills its row; two share it, less the gap between them.
        expect(filled, at).toBeGreaterThanOrEqual(page.list - gaps - 0.5);
        expect(row.length, at).toBeLessThanOrEqual(2);
      }
    }
  });

  it("a word longer than a row breaks inside its tile, and nothing scrolls sideways", async () => {
    const site = tilesSite(() => [
      { name: ENDLESS, description: ENDLESS },
      { name: "Cut", description: "Short." },
    ]);
    for (const page of await tilesAt(inTheme(site, theme), PHONES)) {
      expect(page.cut).toContain(ENDLESS);
      expect(page.outside).toEqual([]);
      expect(page.scrollWidth).toBe(page.clientWidth);
    }
  });

  it("an odd last tile fills its row, and short names stay two to a row", async () => {
    const site = tilesSite(() =>
      ["Cut", "Fade", "Trim", "Dye", "Wax"].map((name) => ({ name })),
    );
    for (const page of await tilesAt(inTheme(site, theme), PHONES)) {
      expect(page.rows.map((row) => row.length)).toEqual([2, 2, 1]);
      expect(page.rows[2]?.[0]).toBeCloseTo(page.list, 0);
    }
  });

  it("from md up, tiles keep their third of a row, the last ones too", async () => {
    for (const page of await tilesAt(
      inTheme(tilesSite(short), theme),
      [768, 1280],
    )) {
      expect(page.rows.map((row) => row.length)).toEqual([3, 2]);
      const widths = page.rows.flat();
      expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(0.5);
      expect(page.cut).toEqual([]);
    }
  });
});

describe("service tiles at 375px", () => {
  it("Ironquill's stay two to a row in clean", async () => {
    const site = inTheme(loadFixture("ironquill-barbers"), "clean");
    const [page] = await tilesAt(site, [375]);

    expect(page?.rows.map((row) => row.length)).toEqual([2, 2, 2]);
  });
});

interface TeamPage {
  readonly clientWidth: number;
  readonly scrollWidth: number;
  /** Words of names and roles measured, those cut, those outside their card. */
  readonly words: number;
  readonly cut: readonly string[];
  readonly outside: readonly string[];
  /** Cards per row, top to bottom, and every card's and photo's width. */
  readonly rows: readonly number[];
  readonly cards: readonly number[];
  readonly photos: readonly number[];
  readonly fontsLoaded: boolean;
}

const MEASURE_TEAM = `document.fonts.ready.then(() => {
  const cut = [], outside = [], rows = new Map(), cards = [], photos = [];
  let words = 0;
  const members = [...document.querySelectorAll("#team [data-team-member]")];
  for (const card of members) {
    const box = card.getBoundingClientRect();
    const style = getComputedStyle(card);
    const left = box.left + parseFloat(style.paddingLeft) - 0.5;
    const right = box.right - parseFloat(style.paddingRight) + 0.5;
    const top = Math.round(box.top);
    rows.set(top, (rows.get(top) ?? 0) + 1);
    cards.push(box.width);
    for (const photo of card.querySelectorAll("img")) photos.push(photo.getBoundingClientRect().width);
    for (const element of card.querySelectorAll("h2, h3, p")) {
      const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        // A break after a hyphen is a proper one.
        for (const match of node.data.matchAll(/[^\\s-]+/g)) {
          const range = document.createRange();
          range.setStart(node, match.index);
          range.setEnd(node, match.index + match[0].length);
          const boxes = [...range.getClientRects()].filter((rect) => rect.width > 0);
          if (boxes.length === 0) continue;
          words += 1;
          if (new Set(boxes.map((rect) => Math.round(rect.top))).size > 1) cut.push(match[0]);
          if (boxes.some((rect) => rect.left < left || rect.right > right)) outside.push(match[0]);
        }
      }
    }
  }
  const families = members.flatMap((card) => [...card.querySelectorAll("h2, h3, p")])
    .map((element) => getComputedStyle(element).fontFamily.split(",")[0].replaceAll('"', ""));
  const loaded = new Set([...document.fonts].filter((face) => face.status === "loaded").map((face) => face.family.replaceAll('"', "")));
  return JSON.stringify({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    words, cut, outside, cards, photos,
    rows: [...rows.values()],
    fontsLoaded: families.length > 0 && families.every((family) => loaded.has(family)),
  });
})`;

type Person = readonly [name: string, role: string];

/** Copperlark's home page: its hero, if wanted, then a team of these people. */
function teamSite(
  people: readonly Person[],
  {
    hero = true,
    photos = true,
    layout = "grid",
  }: {
    readonly hero?: boolean;
    readonly photos?: boolean;
    readonly layout?: TeamSection["layout"];
  } = {},
): SiteFile {
  const site = loadFixture("copperlark-plumbing");
  const photo = site.media?.find((asset) => asset.kind === "image")?.id;
  if (photo === undefined) throw new Error("The fixture has no image.");
  const team = {
    id: "team",
    type: "team",
    layout,
    heading: "Our team",
    members: people.map(([name, role]) => ({
      name,
      role,
      photo_id: photos ? photo : null,
    })),
  } as unknown as TeamSection;
  site.pages[0].sections = hero ? [find(site, "hero").section, team] : [team];
  return site;
}

/** Every phone width measured for a team: the grid changes at 768px. */
const TEAM_PHONES = [320, 375, 414, 767] as const;

const SHORT_TEAM: readonly Person[] = [
  ["Imre", "Stylist"],
  ["Sunniva", "Stylist"],
  ["Tal", "Stylist"],
];
const LONG_TEAM: readonly Person[] = [
  ["Ada Inventa", "Owner"],
  ["Bartholomew Madeup", "Receptionist"],
  ["Gwendolyn Brightwater", "Senior stylist"],
  ["Tal Rook", "Apprentice"],
];

/** Teams that stay two to a row: every word is within the limits. */
const PAIRED: readonly (readonly [string, SiteFile])[] = [
  ["short names", teamSite(SHORT_TEAM)],
  [
    "short hyphenated names",
    teamSite([
      ["Ana Smith-Jones", "Stylist"],
      ["Tal Rook", "Barber"],
      ["Bo Ash", "Owner"],
    ]),
  ],
  [
    // The widest found at each limit when the limits were measured.
    "words exactly at each limit",
    teamSite([
      ["Shannon Donovan", "Receptionist"],
      ["Knudsen Hanbury", "Photographer"],
      ["Unbound Bundook", "Duodenoscopy"],
    ]),
  ],
];

/** Teams with a word too long for half a phone: one card to a row. */
const STACKED: readonly (readonly [string, SiteFile])[] = [
  ["long names", teamSite(LONG_TEAM)],
  ["long names without photos", teamSite(LONG_TEAM, { photos: false })],
  [
    "hyphenated names",
    teamSite([
      ["Oyelaran-Brightwater Finch", "Hairdresser"],
      ["Tal Abernathy-Fairweather", "Stylist"],
      ["Bo Rook", "Apprentice"],
    ]),
  ],
  [
    "two-part surnames",
    teamSite([
      ["Ana Garcia Marchetti", "Therapist"],
      ["Lena van der Brightwater", "Therapist"],
      ["Tomas de la Fuente", "Therapist"],
    ]),
  ],
  [
    "a name one over the limit",
    teamSite([
      ["Ana Anderson", "Stylist"],
      ["Tal", "Stylist"],
      ["Bo Rook", "Stylist"],
    ]),
  ],
  [
    "a name of seven letters, two of them an m",
    teamSite([
      ["Mahmoud Ash", "Stylist"],
      ["Tal", "Stylist"],
      ["Bo Rook", "Stylist"],
    ]),
  ],
  [
    // Not a real role: the widest word measured that counts 13.
    "a role one over the limit",
    teamSite([
      ["Ada Rook", "Nonexpendable"],
      ["Tal", "Stylist"],
      ["Bo Rook", "Stylist"],
    ]),
  ],
  [
    "long roles",
    teamSite([
      ["Ada Rook", "Physiotherapist"],
      ["Bo Tal", "Anaesthesiologist"],
      ["Cy Ash", "Otorhinolaryngologist"],
    ]),
  ],
  [
    "the worst case",
    teamSite([
      [
        "Maximiliane Featherstonehaugh-Konstantinopoulos",
        "Otorhinolaryngologist",
      ],
      ["Tal", "Stylist"],
      ["Bo Rook", "Stylist"],
    ]),
  ],
  [
    "short names in the page's first section",
    teamSite(SHORT_TEAM, { hero: false }),
  ],
  [
    "long names in the page's first section",
    teamSite(LONG_TEAM, { hero: false }),
  ],
];

const teamAt = (site: SiteFile, widths: readonly number[]) =>
  measure<TeamPage>(site, site.pages[0].slug, widths, MEASURE_TEAM);

const spread = (widths: readonly number[]) =>
  widths.length === 0 ? 0 : Math.max(...widths) - Math.min(...widths);

describe.each(THEME_IDS)("a team grid on phones in %s", (theme) => {
  it.each([
    ...PAIRED.map(([label, site]) => [label, 2, site] as const),
    ...STACKED.map(([label, site]) => [label, 1, site] as const),
  ])("%s: whole words, equal cards, %i to a row", async (_, perRow, site) => {
    const pages = await teamAt(inTheme(site, theme), TEAM_PHONES);

    for (const [index, page] of pages.entries()) {
      const at = `at ${String(TEAM_PHONES[index])}px`;
      expect(page.clientWidth, at).toBe(TEAM_PHONES[index]);
      expect(page.fontsLoaded, at).toBe(true);
      expect(page.words, at).toBeGreaterThanOrEqual(6);
      expect(page.cut, at).toEqual([]);
      expect(page.outside, at).toEqual([]);
      expect(page.scrollWidth, at).toBe(page.clientWidth);
      expect(Math.max(...page.rows), at).toBe(perRow);
      expect(spread(page.cards), at).toBeLessThan(0.5);
      expect(spread(page.photos), at).toBeLessThan(0.5);
    }
  });

  it.each(["grid", "list"] as const)(
    "a name or a role longer than a row breaks inside it, and nothing scrolls sideways (%s)",
    async (layout) => {
      for (const person of [
        [ENDLESS, "Stylist"],
        ["Ada Rook", ENDLESS],
      ] as const) {
        const site = teamSite([person, ["Tal", "Stylist"], ["Bo", "Owner"]], {
          layout,
        });
        const pages = await teamAt(inTheme(site, theme), PHONES);
        // At 320px it is longer than a row; at 375px it may just fit one.
        expect(pages[0]?.cut).toEqual([ENDLESS]);
        for (const page of pages) {
          expect(page.outside).toEqual([]);
          expect(page.scrollWidth).toBe(page.clientWidth);
          expect(spread(page.cards)).toBeLessThan(0.5);
          expect(spread(page.photos)).toBeLessThan(0.5);
        }
      }
    },
  );

  it("no realistic role is cut in the list", async () => {
    const site = teamSite(
      [
        ["Ada Rook", "Physiotherapist"],
        ["Bo Tal", "Anaesthesiologist"],
        ["Cy Ash", "Otorhinolaryngologist"],
      ],
      { layout: "list" },
    );
    for (const page of await teamAt(inTheme(site, theme), PHONES)) {
      expect(page.words).toBeGreaterThanOrEqual(9);
      expect(page.cut).toEqual([]);
      expect(page.outside).toEqual([]);
    }
  });

  it("from md up, long names keep two to a row, and three from lg", async () => {
    const [medium, large] = await teamAt(
      inTheme(teamSite(LONG_TEAM), theme),
      [768, 1280],
    );
    expect(medium?.rows).toEqual([2, 2]);
    expect(large?.rows).toEqual([3, 1]);
    for (const page of [medium, large]) {
      expect(page?.cut).toEqual([]);
      expect(spread(page?.cards ?? [0, 9])).toBeLessThan(0.5);
    }
  });
});

describe("the hours section, side by side", () => {
  const WIDE = [768, 1280] as const;

  async function hours(site: SiteFile): Promise<Hours[]> {
    const { slug, section } = find(site, "service_area_hours");
    section.layout = "side_by_side";
    return measure<Hours>(site, slug, WIDE, MEASURE_HOURS(section.id));
  }

  it("is one centred column for a business customers only visit", async () => {
    for (const { content, blocks } of await hours(
      loadFixture("fern-and-fade-studio"),
    )) {
      expect(blocks).toHaveLength(1);
      const [left, right] = blocks[0] ?? [0, 0];
      expect(left - content[0]).toBeGreaterThan(100);
      expect(left - content[0]).toBeCloseTo(content[1] - right, 0);
    }
  });

  it("is two columns that reach both edges when there are areas", async () => {
    for (const { content, blocks } of await hours(
      loadFixture("copperlark-plumbing"),
    )) {
      expect(blocks).toHaveLength(2);
      expect(blocks[0]?.[0]).toBeCloseTo(content[0], 0);
      expect(blocks[1]?.[1]).toBeCloseTo(content[1], 0);
      expect(blocks[1]?.[0]).toBeGreaterThan(blocks[0]?.[1] ?? Infinity);
    }
  });
});
