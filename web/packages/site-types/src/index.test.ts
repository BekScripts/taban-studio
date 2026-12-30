import { readFileSync, readdirSync } from "node:fs";

import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";

import { fullExample } from "./generated/full-example";
import { siteFileSchema, themeContrast, themes } from "./index";
import type { Section, SiteFile, ThemeId } from "./index";

const contracts = new URL("../../../../contracts/", import.meta.url);

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(new URL(path, contracts), "utf8"));
}

function samples(folder: "valid" | "invalid"): string[] {
  return readdirSync(new URL(`examples/${folder}/`, contracts))
    .filter((name) => name.endsWith(".json"))
    .sort();
}

const ajv = new Ajv2020({ allErrors: true });
// Pydantic writes OpenAPI-style `discriminator` objects with a `mapping`, which
// ajv's own discriminator support rejects. Treat it as an annotation: the
// `oneOf` beside it already does the validating.
ajv.addKeyword({ keyword: "discriminator" });
const validate = ajv.compile(readJson("site-file.schema.json") as object);

// Invalid samples the JSON Schema rejects.
const SCHEMA_RULES = [
  "bad-colour.json",
  "captions-bad-language.json",
  "captions-not-vtt.json",
  "booking-url-not-https.json",
  "highlights-too-few.json",
  "highlights-too-many.json",
  "image-without-alt.json",
  "missing-serves.json",
  "order-url-not-https.json",
  "price-group-too-many-items.json",
  "price-list-too-many-groups.json",
  "price-too-long.json",
  "layout-not-allowed.json",
  "media-key-absolute-url.json",
  "media-key-traversal.json",
  "rating-not-integer.json",
  "rating-out-of-range.json",
  "team-bio-too-long.json",
  "team-no-members.json",
  "team-too-many-members.json",
  "unknown-field.json",
  "unknown-icon.json",
  "unknown-kind.json",
  "unknown-motion.json",
  "unknown-palette.json",
  "before-after-too-many-pairs.json",
  "unknown-schema-version.json",
  "unknown-theme.json",
  "video-link-not-a-provider.json",
  "video-link-instagram-story.json",
  "video-link-shorts-bad-id.json",
  "video-link-tiktok-profile.json",
  "video-link-vimeo-bad-hash.json",
  "video-link-youtube-playlist.json",
  "team-booking-url-not-https.json",
];
// One gap in "integer": JSON.parse turns 800.0 into 800, so ajv accepts a
// whole number written with a decimal point. Python rejects it (StrictInt).

// Python-only: rules that span fields, which JSON Schema cannot express.
// parse_site_file in taban-domain rejects these files; the schema accepts them.
// - unique page slugs, section ids and media ids
// - a home page (slug "") must exist
// - media ids referenced by sections, pages and videos must exist, and be the
//   right kind
// - booking as primary action, or a booking section, needs business.booking_url
// - a primary colour override must reach 4.5:1 against the theme's background
//   and surface
// - a video section's file must be a video with a poster
// - a palette must be made for the theme; a before-and-after pair needs two
//   different images
const PYTHON_ONLY = [
  "address-missing-at-location.json",
  "location-on-site.json",
  "location-without-address.json",
  "order-without-url.json",
  "service-areas-missing-on-site.json",
  "booking-section-without-url.json",
  "booking-without-url.json",
  "duplicate-media-id.json",
  "duplicate-page-slug.json",
  "duplicate-section-id.json",
  "no-home-page.json",
  "override-low-contrast.json",
  "unknown-media-in-page.json",
  "unknown-media-in-section.json",
  "unknown-poster-in-video.json",
  "video-file-without-poster.json",
  "video-section-image-media.json",
  "palette-not-allowed.json",
  "before-after-same-image.json",
  "before-after-video.json",
];

describe("valid samples", () => {
  it.each(samples("valid"))("%s passes the JSON Schema", (name) => {
    const ok = validate(readJson(`examples/valid/${name}`));

    expect(validate.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });
});

describe("invalid samples", () => {
  it("lists every invalid sample as either a schema rule or Python-only", () => {
    expect([...SCHEMA_RULES, ...PYTHON_ONLY].sort()).toEqual(
      samples("invalid"),
    );
  });

  it.each(SCHEMA_RULES)("%s fails the JSON Schema", (name) => {
    expect(validate(readJson(`examples/invalid/${name}`))).toBe(false);
  });

  it.each(PYTHON_ONLY)(
    "%s passes the JSON Schema; only Python rejects it",
    (name) => {
      expect(validate(readJson(`examples/invalid/${name}`))).toBe(true);
    },
  );
});

describe("generated types", () => {
  it("type the full sample exactly as it is on disk", () => {
    // fullExample is valid/full.json assigned to the generated SiteFile type;
    // `make check-web` type-checks it. This test proves it is the same data.
    expect(fullExample).toEqual(readJson("examples/valid/full.json"));
  });

  it("tell sections apart by their type", () => {
    const sections: Section[] = fullExample.pages.flatMap(
      (page) => page.sections,
    );

    const types = new Set(sections.map((section) => section.type));

    expect(types.size).toBe(16);
  });
});

describe("generated themes", () => {
  it("hold the catalogue exactly as contracts/themes.json has it", () => {
    const catalogue = readJson("themes.json") as Record<
      string,
      { tokens: unknown; contrast: unknown }
    >;

    expect(Object.keys(themes).sort()).toEqual(Object.keys(catalogue).sort());
    for (const [id, entry] of Object.entries(catalogue)) {
      expect(themes[id as ThemeId]).toEqual(entry.tokens);
      expect(themeContrast[id as ThemeId]).toEqual(entry.contrast);
    }
  });

  it("use the same theme ids as the site file", () => {
    // Fails to type-check if either side has an id the other lacks.
    const fromSiteFile: SiteFile["theme"]["id"][] = Object.keys(
      themes,
    ) as ThemeId[];
    const fromThemes: ThemeId[] = fromSiteFile;

    expect(fromThemes.sort()).toEqual([
      "bold",
      "clean",
      "editorial",
      "rich",
      "soft",
      "warm",
    ]);
  });

  it("pass every checked contrast pair in every theme", () => {
    const failing = Object.values(themeContrast)
      .flat()
      .filter((check) => check.ratio < check.minimum);

    expect(failing).toEqual([]);
  });
});

describe("siteFileSchema", () => {
  it("is the contract's schema, exactly", () => {
    expect(siteFileSchema).toEqual(readJson("site-file.schema.json"));
  });
});
