// @vitest-environment jsdom
import type { Placeholder, SiteFile } from "@taban/site-types";
import { describe, expect, it } from "vitest";

import type { BusinessKind } from "./labels.ts";
import { backgroundVideo } from "./media.ts";
import { placeholderLocations } from "./placeholders.ts";
import {
  jsonForScript,
  SCHEMA_TYPES,
  structuredData,
} from "./structured-data.ts";
import type { StructuredData } from "./structured-data.ts";
import {
  fixtureSlugs,
  loadFixture,
  loadSample,
  render,
  scriptProblems,
  socialTags,
} from "./testing.tsx";

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

/** The structured data a rendered page carries, read back as a browser would. */
function dataIn(doc: Document): StructuredData {
  const block = doc.head.querySelector(
    'script[type="application/ld+json"][data-structured-data]',
  );
  return JSON.parse(block?.textContent ?? "null") as StructuredData;
}

/** The text between the data block's tags, exactly as written. */
function rawBlock(html: string): string {
  const open = '<script type="application/ld+json" data-structured-data="">';
  const start = html.indexOf(open) + open.length;
  return html.slice(start, html.indexOf("</script>", start));
}

function placeholder(note: string): Placeholder {
  return { placeholder: true, note };
}

/** Every key, at any depth, of a JSON value. */
function keysIn(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysIn);
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([key, inner]) => [
      key,
      ...keysIn(inner),
    ]);
  }
  return [];
}

/** Every string, at any depth, with the key it sits under. */
function stringsIn(value: unknown, key = ""): [string, string][] {
  if (typeof value === "string") return [[key, value]];
  if (Array.isArray(value))
    return value.flatMap((inner) => stringsIn(inner, key));
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([inner, item]) =>
      stringsIn(item, inner),
    );
  }
  return [];
}

const DAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
].map((day) => `https://schema.org/${day}`);

/**
 * From schema.org: each type `SCHEMA_TYPES` uses, and the type above it,
 * up to `LocalBusiness` (https://schema.org/LocalBusiness, "More specific
 * Types").
 */
const PARENT: Readonly<Record<string, string | null>> = {
  LocalBusiness: null,
  HomeAndConstructionBusiness: "LocalBusiness",
  HealthAndBeautyBusiness: "LocalBusiness",
  FoodEstablishment: "LocalBusiness",
  AutomotiveBusiness: "LocalBusiness",
  Store: "LocalBusiness",
};

/**
 * From schema.org: the properties each type expects, limited to those a
 * site file can fill. On `LocalBusiness`, each comes from a type it
 * inherits: `name`, `url` and `sameAs` from Thing, `telephone` and `address` from
 * Organization and Place, `areaServed` from Organization, and
 * `openingHoursSpecification` from Place.
 */
const LOCAL_BUSINESS: readonly string[] = [
  "@context",
  "@type",
  "name",
  "url",
  "telephone",
  "openingHoursSpecification",
  "address",
  "areaServed",
  "sameAs",
];
/** The same, for data written without the site's address. */
const WITHOUT_URL = LOCAL_BUSINESS.filter((key) => key !== "url");
const POSTAL_ADDRESS: readonly string[] = [
  "@type",
  "streetAddress",
  "addressLocality",
  "addressRegion",
  "postalCode",
  "addressCountry",
];
const OPENING_HOURS: readonly string[] = [
  "@type",
  "dayOfWeek",
  "opens",
  "closes",
];

/** Properties that would claim what a site file never states. */
const NEVER = [
  "aggregateRating",
  "review",
  "priceRange",
  "makesOffer",
  "hasOfferCatalog",
  "foundingDate",
  "award",
  "employee",
  "founder",
  "slogan",
  "image",
  "logo",
];

type JsonObject = Readonly<Record<string, unknown>>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A list in the data, or no items when the property is absent. */
function listIn(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

/** Whether a value is a string the pattern matches whole. */
function matches(value: unknown, pattern: RegExp): boolean {
  return typeof value === "string" && pattern.test(value);
}

/**
 * Checks structured data, read as plain JSON, against what schema.org
 * expects of each type and the value types the site file guarantees.
 * `url` must be the home page's address on `siteUrl`, and absent without one.
 * Returns each problem; empty when all is well.
 */
function shapeProblems(json: unknown, siteUrl?: string): string[] {
  if (!isObject(json)) return ["not an object"];
  const problems: string[] = [];
  const type = json["@type"];
  let ancestor = typeof type === "string" ? PARENT[type] : undefined;
  if (type !== "LocalBusiness") {
    while (typeof ancestor === "string" && ancestor !== "LocalBusiness") {
      ancestor = PARENT[ancestor];
    }
    if (ancestor !== "LocalBusiness") {
      problems.push(`${String(type)} is no LocalBusiness`);
    }
  }
  if (json["@context"] !== "https://schema.org") problems.push("@context");
  for (const key of Object.keys(json)) {
    if (!LOCAL_BUSINESS.includes(key)) problems.push(`LocalBusiness.${key}`);
  }
  if (typeof json["name"] !== "string") problems.push("name");
  if (json["url"] !== (siteUrl === undefined ? undefined : `${siteUrl}/`)) {
    problems.push("url");
  }
  if (
    json["telephone"] !== undefined &&
    !matches(json["telephone"], /^\+[1-9][0-9]{6,14}$/)
  ) {
    problems.push("telephone");
  }
  const address = json["address"];
  if (address !== undefined) {
    if (!isObject(address)) {
      problems.push("address");
    } else {
      for (const key of Object.keys(address)) {
        if (!POSTAL_ADDRESS.includes(key)) {
          problems.push(`PostalAddress.${key}`);
        }
      }
      if (address["@type"] !== "PostalAddress") problems.push("address type");
      if (
        address["addressCountry"] !== undefined &&
        !matches(address["addressCountry"], /^[A-Z]{2}$/)
      ) {
        problems.push("addressCountry");
      }
    }
  }
  for (const period of listIn(json["openingHoursSpecification"])) {
    if (!isObject(period)) {
      problems.push("openingHoursSpecification");
      continue;
    }
    for (const key of Object.keys(period)) {
      if (!OPENING_HOURS.includes(key)) {
        problems.push(`OpeningHoursSpecification.${key}`);
      }
    }
    if (period["@type"] !== "OpeningHoursSpecification") {
      problems.push("hours type");
    }
    if (!DAYS.includes(String(period["dayOfWeek"]))) problems.push("dayOfWeek");
    // schema.org's Time, as hh:mm.
    for (const time of [period["opens"], period["closes"]]) {
      if (!matches(time, /^([01][0-9]|2[0-3]):[0-5][0-9]$/)) {
        problems.push("time");
      }
    }
  }
  for (const area of listIn(json["areaServed"])) {
    if (typeof area !== "string") problems.push("areaServed");
  }
  for (const link of listIn(json["sameAs"])) {
    if (!matches(link, /^https:\/\/\S+$/)) problems.push("sameAs");
  }
  for (const key of keysIn(json)) {
    if (NEVER.includes(key)) problems.push(`never: ${key}`);
  }
  return problems;
}

/** Every string the business holds, at any depth. */
function businessStrings(site: SiteFile): Set<string> {
  return new Set(stringsIn(site.business).map(([, value]) => value));
}

/**
 * Strings in the structured data that are not the site file's own: every
 * value but the fixed `@context`, the type names, the days and the site's
 * address (which `shapeProblems` checks) must be a value from the business,
 * unchanged.
 */
function invented(data: StructuredData, site: SiteFile): string[] {
  const own = businessStrings(site);
  return stringsIn(data)
    .filter(([key]) => !["@context", "@type", "dayOfWeek", "url"].includes(key))
    .filter(([, value]) => !own.has(value))
    .map(([key, value]) => `${key}: ${value}`);
}

function minimalWith(change: (site: SiteFile) => void): SiteFile {
  const site = loadSample("minimal");
  change(site);
  return site;
}

describe("the kind-to-type table", () => {
  it("gives every kind a type that is a LocalBusiness on schema.org", () => {
    for (const type of Object.values(SCHEMA_TYPES)) {
      expect(PARENT[type], type).not.toBeUndefined();
    }
  });

  it.each([
    ["trade", "HomeAndConstructionBusiness"],
    ["home_services", "LocalBusiness"],
    ["beauty", "HealthAndBeautyBusiness"],
    ["wellness", "HealthAndBeautyBusiness"],
    ["food", "FoodEstablishment"],
    ["fitness", "LocalBusiness"],
    ["health", "LocalBusiness"],
    ["auto", "AutomotiveBusiness"],
    ["retail", "Store"],
    ["education", "LocalBusiness"],
    ["pet_care", "LocalBusiness"],
    ["other", "LocalBusiness"],
  ] as const)("writes %s as %s, whatever the trade says", (kind, type) => {
    const site = minimalWith((file) => {
      file.business.kind = kind satisfies BusinessKind;
      file.business.trade = "dentist";
    });

    expect(structuredData(site)["@type"]).toBe(type);
  });
});

describe("structuredData", () => {
  it("describes the full sample with every field, in a fixed order", () => {
    const site = loadSample("full");

    expect(structuredData(site)).toEqual({
      "@context": "https://schema.org",
      "@type": "HomeAndConstructionBusiness",
      name: "Fictional Falls Plumbing Co.",
      telephone: "+15555550142",
      openingHoursSpecification: [
        {
          "@type": "OpeningHoursSpecification",
          dayOfWeek: "https://schema.org/Monday",
          opens: "08:00",
          closes: "12:00",
        },
        {
          "@type": "OpeningHoursSpecification",
          dayOfWeek: "https://schema.org/Monday",
          opens: "13:00",
          closes: "17:00",
        },
        {
          "@type": "OpeningHoursSpecification",
          dayOfWeek: "https://schema.org/Saturday",
          opens: "22:00",
          closes: "06:00",
        },
      ],
      address: {
        "@type": "PostalAddress",
        streetAddress: "1 Example Lane",
        addressLocality: "Fictional Falls",
        addressRegion: "Example State",
        postalCode: "00000",
        addressCountry: "US",
      },
      areaServed: ["Fictional Falls", "North Example"],
      sameAs: [
        "https://facebook.example/fictional-falls-plumbing",
        "https://instagram.example/fictional-falls-plumbing",
        "https://yelp.example/fictional-falls-plumbing",
        "https://maps.example/fictional-falls-plumbing",
      ],
    });
    expect(Object.keys(structuredData(site))).toEqual(WITHOUT_URL);
  });

  it("writes the home page's address right after the name, only when given the site's", () => {
    const site = loadSample("full");
    const without = structuredData(site);
    const { url, ...rest } = structuredData(site, "https://fictional.example");

    expect(url).toBe("https://fictional.example/");
    expect(rest).toEqual(without);
    expect(without).not.toHaveProperty("url");
    expect(
      Object.keys(structuredData(site, "https://fictional.example")),
    ).toEqual(LOCAL_BUSINESS);
  });

  it("matches the properties schema.org expects, for every kind and both samples", () => {
    for (const sample of ["minimal", "full"] as const) {
      for (const kind of Object.keys(SCHEMA_TYPES) as BusinessKind[]) {
        const site = loadSample(sample);
        site.business.kind = kind;

        expect(shapeProblems(structuredData(site)), kind).toEqual([]);
        expect(
          shapeProblems(
            structuredData(site, "https://fictional.example"),
            "https://fictional.example",
          ),
          kind,
        ).toEqual([]);
      }
    }
  });

  it("fails the shape check on a rating, an unknown type or a malformed value", () => {
    expect(
      shapeProblems({
        "@context": "https://schema.org",
        "@type": "Plumber",
        name: "Fictional",
        url: "https://elsewhere.example/",
        image: "https://fictional.example/van.webp",
        telephone: "555-0142",
        aggregateRating: { ratingValue: 5 },
        openingHoursSpecification: [
          {
            "@type": "OpeningHoursSpecification",
            dayOfWeek: "Mon",
            opens: "9am",
            closes: "17:00",
          },
        ],
        sameAs: ["http://example.com"],
      }),
    ).toEqual([
      "Plumber is no LocalBusiness",
      "LocalBusiness.image",
      "LocalBusiness.aggregateRating",
      "url",
      "telephone",
      "dayOfWeek",
      "time",
      "sameAs",
      "never: image",
      "never: aggregateRating",
    ]);
  });

  it("writes no address for a business that only travels, even when the file holds one", () => {
    const site = loadSample("full");
    site.business.serves = "on_site";

    const data = structuredData(site);
    const json = JSON.stringify(data);

    expect(data.address).toBeUndefined();
    for (const part of ["1 Example Lane", "00000", "Example State"]) {
      expect(json).not.toContain(part);
    }
    expect(data.areaServed).toEqual(["Fictional Falls", "North Example"]);
  });

  it("writes no service areas for a business customers visit, even when the file lists some", () => {
    const site = loadSample("full");
    site.business.serves = "at_location";

    const data = structuredData(site);

    expect(data.areaServed).toBeUndefined();
    expect(data.address?.streetAddress).toBe("1 Example Lane");
  });

  it("writes the address's own country, and none when the file has none", () => {
    const withCountry = loadSample("full");
    const without = loadSample("full");
    const address = without.business.address;
    if (address === undefined || address === null || "placeholder" in address) {
      throw new Error("The full sample has an address.");
    }
    delete address.country;

    expect(structuredData(withCountry).address?.addressCountry).toBe("US");
    expect(structuredData(without).address).not.toHaveProperty(
      "addressCountry",
    );
  });

  it.each([
    [
      "the phone",
      (site: SiteFile) => {
        site.business.phone = placeholder("Owner to confirm the phone");
      },
      "telephone",
    ],
    [
      "the hours",
      (site: SiteFile) => {
        site.business.hours = placeholder("Owner to confirm the hours");
      },
      "openingHoursSpecification",
    ],
    [
      "the address",
      (site: SiteFile) => {
        site.business.address = placeholder("Owner to confirm the address");
      },
      "address",
    ],
    [
      "every service area",
      (site: SiteFile) => {
        site.business.service_areas = [
          placeholder("Owner to confirm the first area"),
          placeholder("Owner to confirm the second area"),
        ];
      },
      "areaServed",
    ],
  ] as const)(
    "leaves out %s when it is a placeholder, and keeps the rest",
    (_, change, property) => {
      const site = loadSample("full");
      change(site);

      const data = structuredData(site);

      expect(data).not.toHaveProperty(property);
      expect(Object.keys(data)).toEqual(
        WITHOUT_URL.filter((key) => key !== property),
      );
      expect(JSON.stringify(data)).not.toContain("Owner to confirm");
    },
  );

  it("leaves out a placeholder service area and keeps the others, in order", () => {
    const site = loadSample("full");

    expect(structuredData(site).areaServed).toEqual([
      "Fictional Falls",
      "North Example",
    ]);
  });

  it("writes no placeholder's note, and nothing that is not the site file's own", () => {
    const site = loadSample("full");
    const notes = placeholderLocations(site).map(({ note }) => note);

    const data = structuredData(site);

    expect(notes.length).toBeGreaterThan(0);
    for (const note of notes) {
      expect(JSON.stringify(data)).not.toContain(note);
    }
    expect(invented(data, site)).toEqual([]);
  });

  it("writes no opening hours, social profiles or service areas when the file has none", () => {
    const site = minimalWith((file) => {
      file.business.hours = { periods: [] };
      file.business.social = {
        facebook: null,
        instagram: null,
        yelp: null,
        google_business_profile: null,
      };
    });
    site.business.service_areas = [];

    expect(structuredData(site)).toEqual({
      "@context": "https://schema.org",
      "@type": "HomeAndConstructionBusiness",
      name: "Fictional Falls Plumbing Co.",
      telephone: "+15555550142",
    });
  });
});

describe("jsonForScript", () => {
  it("leaves no character that could end or confuse a script, and reads back unchanged", () => {
    const site = loadSample("minimal");
    site.business.name = "</script><!--<script>&amp; \u2028\u2029 > done";

    const json = jsonForScript(structuredData(site));

    expect(json).not.toMatch(/[<>&\u2028\u2029]/);
    expect((JSON.parse(json) as { name: string }).name).toBe(
      site.business.name,
    );
  });
});

const HOSTILE = [
  "</script><script>alert(1)</script>",
  "</SCRIPT ><script>alert(1)</script>",
  "<!--<script>alert(1)</script>-->",
  "</script\t><img src=x onerror=alert(1)>",
  "line\u2028separator\u2029paragraph",
  "&lt;b&gt; and &amp; stay as written",
  '"quoted" \\ back\\slash',
  "$& $' $` $$ replacement patterns",
  '<script type="application/ld+json" data-structured-data=""></script>',
];

describe("a hostile site file, with the structured data on", () => {
  it.each(HOSTILE)(
    "keeps %j inside the data, and runs nothing",
    async (text) => {
      const site = loadSample("full");
      site.business.name = text;
      site.business.service_areas = [text, "North Example"];
      const address = site.business.address;
      if (
        address === undefined ||
        address === null ||
        "placeholder" in address
      ) {
        throw new Error("The full sample has an address.");
      }
      address.street = text;
      address.city = text;
      const [page] = site.pages;
      page.seo.title = text;
      page.seo.description = text;

      const html = await render(site, "", "preview", true);
      const doc = parse(html);
      const data = dataIn(doc);

      expect(
        scriptProblems(doc, { heroVideo: false, structuredData: true }),
      ).toEqual([]);
      expect(html.match(/<script/gi)).toHaveLength(1);
      expect(rawBlock(html)).not.toContain("<");
      expect(data.name).toBe(text);
      expect(data.areaServed).toEqual([text, "North Example"]);
      expect(data.address).toMatchObject({
        streetAddress: text,
        addressLocality: text,
      });
      expect(socialTags(doc)).toEqual([
        ["og:title", text],
        ["og:description", text],
        ["og:type", "website"],
        ["og:site_name", text],
        ["twitter:card", "summary"],
      ]);
      expect(doc.querySelector("title")?.textContent).toBe(text);
    },
  );
});

describe("the structured data", () => {
  it("is not written unless the caller asks for it", async () => {
    const html = await render(loadSample("full"));

    expect(html).not.toContain("application/ld+json");
    expect(html).not.toContain("data-structured-data");
  });

  it("is written in preview as in publish, from the same file", async () => {
    const site = loadSample("minimal");

    const preview = dataIn(parse(await render(site, "", "preview", true)));
    const publish = dataIn(parse(await render(site, "", "publish", true)));

    expect(preview).toEqual(publish);
  });

  it("leaves out every placeholder in preview, and shows no note in the head", async () => {
    const site = loadSample("full");
    site.business.phone = placeholder("Owner to confirm the phone");
    site.business.hours = placeholder("Owner to confirm the hours");
    const notes = placeholderLocations(site).map(({ note }) => note);

    const doc = parse(await render(site, "", "preview", true));
    const data = dataIn(doc);

    expect(data).not.toHaveProperty("telephone");
    expect(data).not.toHaveProperty("openingHoursSpecification");
    expect(data.areaServed).toEqual(["Fictional Falls", "North Example"]);
    for (const note of notes) {
      expect(doc.head.outerHTML).not.toContain(note);
    }
  });
});

const fixturePages = fixtureSlugs().flatMap((slug) =>
  loadFixture(slug).pages.map((page) => [slug, page.slug] as const),
);

describe.each(fixturePages)(
  "fixture %s, page /%s, with the structured data on",
  (slug, pageSlug) => {
    it("adds only the data block, which describes the business with nothing invented", async () => {
      const site = loadFixture(slug);
      const page = site.pages.find((candidate) => candidate.slug === pageSlug);
      const heroVideo =
        page !== undefined && backgroundVideo(site, page) !== null;

      const without = await render(site, pageSlug, "publish");
      const html = await render(site, pageSlug, "publish", true);
      const doc = parse(html);
      const data = dataIn(doc);

      expect(scriptProblems(doc, { heroVideo, structuredData: true })).toEqual(
        [],
      );
      expect(html.match(/<script/gi)).toHaveLength(heroVideo ? 2 : 1);
      expect(
        html.replace(
          `<script type="application/ld+json" data-structured-data="">${rawBlock(html)}</script>`,
          "",
        ),
      ).toBe(without);
      expect(data).toEqual(structuredData(site));
      expect(data["@type"]).toBe(SCHEMA_TYPES[site.business.kind]);
      expect(data.name).toBe(site.business.name);
      expect(shapeProblems(data)).toEqual([]);
      expect(invented(data, site)).toEqual([]);
      expect(socialTags(doc)).toEqual([
        ["og:title", page?.seo.title],
        ["og:description", page?.seo.description],
        ["og:type", "website"],
        ["og:site_name", site.business.name],
        ["twitter:card", "summary"],
      ]);
    });
  },
);

describe("the fixtures' structured data", () => {
  it("keeps the address of every business that only travels out of the head", async () => {
    const travelling = fixtureSlugs()
      .map(loadFixture)
      .filter((site) => site.business.serves === "on_site");

    expect(travelling.length).toBeGreaterThan(0);
    for (const site of travelling) {
      site.business.address = {
        street: "9 Hidden Yard",
        city: "Homeville",
        region: "Example State",
        postal_code: "99999",
      };
      const doc = parse(await render(site, "", "publish", true));

      expect(dataIn(doc)).not.toHaveProperty("address");
      expect(doc.head.outerHTML).not.toMatch(/Hidden Yard|Homeville|99999/);
    }
  });
});
