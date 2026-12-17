// @vitest-environment jsdom
/**
 * Section behaviour: each section type in both layouts and every theme,
 * placeholders in each fillable field, hidden sections, empty optional
 * fields, which image loads first, and how text sits over an image. The
 * page-wide rules (one h1, heading order, tokens only, tap targets, no
 * script, axe-core) run over both layouts in `render.test.ts` and
 * `a11y.test.ts`.
 */
import type {
  AboutSection,
  CtaBandSection,
  HeroSection,
  Section,
  ServiceAreaHoursSection,
  ServicesSection,
  SiteFile,
  ThemeId,
} from "@solise/site-types";
import { describe, expect, it } from "vitest";

import { PANELS } from "../blocks/backdrop.tsx";
import { LAYOUTS, withOtherLayouts } from "../layouts.ts";
import { UnpublishablePlaceholderError } from "../placeholders.ts";
import type { RenderMode } from "../context.tsx";
import { loadSample, render, THEME_IDS } from "../testing.tsx";

const HERO: HeroSection = {
  id: "hero",
  type: "hero",
  layout: "split",
  heading: "Plumbing help in Fictional Falls",
  subheading: "Same-day visits across the fictional valley.",
  media_id: "van-photo",
};
const SERVICES: ServicesSection = {
  id: "services",
  type: "services",
  layout: "grid",
  heading: "What we do",
  intro: "Every job priced before we start.",
  items: [
    {
      name: "Drain cleaning",
      description: "Blocked sinks and drains.",
      image_id: "drain-photo",
    },
    { name: "Leak repair", description: "Dripping taps and burst pipes." },
  ],
};
/** SERVICES' items, every one with an image. */
const ALL_PICTURED: ServicesSection["items"] = [
  { name: "Drain cleaning", image_id: "drain-photo" },
  { name: "Leak repair", image_id: "drain-photo" },
];
const ABOUT: AboutSection = {
  id: "about",
  type: "about",
  layout: "split",
  heading: "About us",
  body: "An invented family business.\n\nIt exists only in tests.",
  image_id: "team-photo",
};
const CTA: CtaBandSection = {
  id: "cta",
  type: "cta_band",
  layout: "full_width",
  heading: "Need a plumber today?",
  text: "Tell us what's wrong and we'll send a price.",
  background_image_id: "van-photo",
};
const AREAS: ServiceAreaHoursSection = {
  id: "area-hours",
  type: "service_area_hours",
  layout: "side_by_side",
  heading: "Where and when we work",
};
const SECTIONS = [HERO, SERVICES, ABOUT, CTA, AREAS] as const;

/**
 * The minimal sample, which holds no placeholders, with the full sample's
 * media, two service areas and the given sections on its home page.
 */
function siteWith(
  sections: readonly Section[],
  theme: ThemeId = "clean",
): SiteFile {
  const site = loadSample("minimal");
  site.media = loadSample("full").media ?? [];
  site.business.service_areas = ["Fictional Falls", "North Example"];
  site.theme = { id: theme };
  site.pages[0].sections = structuredClone([
    ...sections,
  ]) as SiteFile["pages"][number]["sections"];
  return site;
}

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

async function page(
  site: SiteFile,
  mode: RenderMode = "preview",
  slug = "",
): Promise<Document> {
  return parse(await render(site, slug, mode));
}

function text(element: Element | null): string {
  return (element?.textContent ?? "").replaceAll(/\s+/g, " ").trim();
}

/** What each section type must show, in either layout. */
const CONTENT: Readonly<Record<string, (section: Element) => void>> = {
  hero(section) {
    expect(text(section)).toContain(
      "Same-day visits across the fictional valley.",
    );
    expect(section.querySelector('a[href="tel:+15555550142"]')).not.toBeNull();
    expect(section.querySelector("img")?.getAttribute("alt")).toBe(
      "A white van with a fictional plumbing logo",
    );
  },
  services(section) {
    expect(text(section)).toContain("Every job priced before we start.");
    expect(
      [...section.querySelectorAll("li h3")].map((heading) => text(heading)),
    ).toEqual(["Drain cleaning", "Leak repair"]);
    expect(text(section)).toContain("Dripping taps and burst pipes.");
  },
  about(section) {
    expect(
      [...section.querySelectorAll("p")].map((paragraph) => text(paragraph)),
    ).toEqual(["An invented family business.", "It exists only in tests."]);
    expect(section.querySelector("img")?.getAttribute("alt")).toBe(
      "Two plumbers in matching overalls",
    );
  },
  cta_band(section) {
    expect(text(section)).toContain("we'll send a price.");
    expect(section.querySelector('a[href="tel:+15555550142"]')).not.toBeNull();
  },
  service_area_hours(section) {
    expect(
      [...section.querySelectorAll("h3")].map((heading) => text(heading)),
    ).toEqual(["Service areas", "Opening hours"]);
    expect(
      [...section.querySelectorAll("li")].map((item) => text(item)),
    ).toEqual(["Fictional Falls", "North Example"]);
    expect(section.querySelectorAll("dt")).toHaveLength(7);
  },
};

const variants = SECTIONS.flatMap((section) =>
  LAYOUTS[section.type].flatMap((layout) =>
    THEME_IDS.map((theme) => [section.type, layout, theme, section] as const),
  ),
);

describe.each(variants)("%s (%s) in %s", (type, layout, theme, section) => {
  it("renders its heading and content, and publishes", async () => {
    // A hero in front, so every other section's heading is an h2.
    const sections =
      type === "hero"
        ? [{ ...section, layout }]
        : [
            { ...HERO, media_id: null },
            { ...section, layout },
          ];
    const doc = await page(siteWith(sections as Section[], theme), "publish");

    const element = doc.getElementById(section.id);
    expect(element?.tagName).toBe("SECTION");
    expect(element?.getAttribute("aria-labelledby")).toBe(
      `${section.id}-heading`,
    );
    expect(doc.getElementById(`${section.id}-heading`)?.tagName).toBe(
      type === "hero" ? "H1" : "H2",
    );
    expect(text(doc.getElementById(`${section.id}-heading`))).toBe(
      section.heading,
    );
    CONTENT[type]?.(element as Element);
    expect(element?.querySelector("[data-placeholder]")).toBeNull();
  });
});

const placeholder = (note: string) => ({ placeholder: true, note }) as const;

/** Each fillable field of each section, made a placeholder. */
const FILLABLE: readonly (readonly [string, Section, string])[] = [
  ["hero heading", { ...HERO, heading: placeholder("n") }, "heading"],
  ["hero subheading", { ...HERO, subheading: placeholder("n") }, "subheading"],
  ["services heading", { ...SERVICES, heading: placeholder("n") }, "heading"],
  ["services intro", { ...SERVICES, intro: placeholder("n") }, "intro"],
  [
    "a service's name",
    {
      ...SERVICES,
      items: [{ name: placeholder("n") }, ...SERVICES.items.slice(1)],
    },
    "items[0].name",
  ],
  [
    "a service's description",
    {
      ...SERVICES,
      items: [
        SERVICES.items[0],
        { name: "Leak repair", description: placeholder("n") },
      ],
    },
    "items[1].description",
  ],
  ["about heading", { ...ABOUT, heading: placeholder("n") }, "heading"],
  ["about body", { ...ABOUT, body: placeholder("n") }, "body"],
  ["cta heading", { ...CTA, heading: placeholder("n") }, "heading"],
  ["cta text", { ...CTA, text: placeholder("n") }, "text"],
  ["areas heading", { ...AREAS, heading: placeholder("n") }, "heading"],
];

describe.each(FILLABLE)("a placeholder in the %s", (_label, section, field) => {
  const location = `pages[0].sections[0].${field}`;

  it.each(LAYOUTS[section.type])(
    "shows a badge in preview (%s)",
    async (layout) => {
      const doc = await page(
        siteWith([{ ...section, layout } as Section]),
        "preview",
      );

      const badge = doc
        .getElementById(section.id)
        ?.querySelector("[data-placeholder]");
      expect(text(badge ?? null)).toBe("Needs: n");
    },
  );

  it("stops a publish, naming its location", async () => {
    await expect(render(siteWith([section]), "", "publish")).rejects.toThrow(
      new UnpublishablePlaceholderError(location, "n"),
    );
  });
});

describe("a placeholder in the business details", () => {
  it.each([
    ["a service area", "business.service_areas[1]"],
    ["the hours note", "business.hours.note"],
  ])(
    "shows in the service area and hours section: %s",
    async (_label, location) => {
      const site = siteWith([AREAS]);
      if (location.endsWith("note")) {
        site.business.hours = {
          ...site.business.hours,
          note: placeholder("n"),
        } as typeof site.business.hours;
      } else {
        site.business.service_areas = ["Fictional Falls", placeholder("n")];
      }

      const doc = await page(site);
      expect(
        doc.getElementById("area-hours")?.querySelector("[data-placeholder]"),
      ).not.toBeNull();
      await expect(render(site, "", "publish")).rejects.toThrow(
        new UnpublishablePlaceholderError(location, "n"),
      );
    },
  );
});

describe.each(SECTIONS.map((section) => [section.type, section] as const))(
  "a hidden %s",
  (_type, section) => {
    it("renders nothing", async () => {
      const visible = section.type === "about" ? SERVICES : ABOUT;
      const doc = await page(siteWith([{ ...section, hidden: true }, visible]));

      expect(doc.getElementById(section.id)).toBeNull();
      expect(doc.querySelector("main")?.children).toHaveLength(1);
    });
  },
);

describe("optional fields left empty", () => {
  it.each(LAYOUTS.hero)(
    "a hero without media is text alone (%s)",
    async (layout) => {
      const doc = await page(
        siteWith([{ ...HERO, layout, media_id: null, subheading: null }]),
      );
      const hero = doc.getElementById("hero");

      expect(hero?.querySelector("img")).toBeNull();
      expect(hero?.querySelector("[data-panel]")).toBeNull();
      expect(hero?.querySelectorAll("h1, a")).toHaveLength(2);
    },
  );

  it.each(LAYOUTS.hero)(
    "a hero video shows its poster image (%s)",
    async (layout) => {
      const doc = await page(
        siteWith([{ ...HERO, layout, media_id: "van-tour" }]),
      );

      expect(
        doc.getElementById("hero")?.querySelector("img")?.getAttribute("alt"),
      ).toBe("A white van with a fictional plumbing logo");
      expect(doc.querySelector("video")).toBeNull();
    },
  );

  it("a hero video without a poster shows no picture", async () => {
    const site = siteWith([{ ...HERO, media_id: "van-tour" }]);
    site.media = (site.media ?? []).map((asset) =>
      asset.kind === "video" ? { ...asset, poster_id: null } : asset,
    );

    const doc = await page(site);

    expect(doc.getElementById("hero")?.querySelector("img")).toBeNull();
  });

  it.each(LAYOUTS.about)(
    "about without an image is text alone (%s)",
    async (layout) => {
      const doc = await page(siteWith([{ ...ABOUT, layout, image_id: null }]));
      const about = doc.getElementById("about");

      expect(about?.querySelector("img")).toBeNull();
      expect(about?.querySelectorAll("p")).toHaveLength(2);
      expect(about?.querySelector(".md\\:grid-cols-2")).toBeNull();
    },
  );

  it("a full-width band without an image is drawn in the primary colour", async () => {
    const doc = await page(
      siteWith([{ ...CTA, background_image_id: null, text: null }]),
    );
    const band = doc.getElementById("cta");

    expect(band?.className).toContain("bg-primary text-on-primary");
    expect(band?.querySelector("img")).toBeNull();
    expect(band?.querySelector("p")).toBeNull();
    expect(band?.querySelector("a")?.className).toContain(
      "bg-on-primary text-primary",
    );
  });

  it("an inset band without an image is a panel on the surface colour", async () => {
    const doc = await page(
      siteWith([{ ...CTA, layout: "inset", background_image_id: null }]),
    );
    const band = doc.getElementById("cta");

    expect(band?.querySelector(".bg-surface.rounded-large")).not.toBeNull();
    expect(band?.querySelector("img")).toBeNull();
    expect(band?.querySelector("a")?.className).toContain(
      "bg-button-background",
    );
  });

  it("a service without a description or image is its name alone", async () => {
    const doc = await page(
      siteWith([
        { ...SERVICES, intro: null, items: [{ name: "Leak repair" }] },
      ]),
    );
    const services = doc.getElementById("services");

    expect(text(services?.querySelector("li") ?? null)).toBe("Leak repair");
    expect(services?.querySelector("p")).toBeNull();
  });

  it("a grid with some service images shows none, so the cards match", async () => {
    // SERVICES is mixed: the first item has an image, the second has none.
    const doc = await page(siteWith([SERVICES]));
    const cards = doc.getElementById("services")?.querySelectorAll("li");

    expect(cards).toHaveLength(2);
    expect(doc.getElementById("services")?.querySelector("img")).toBeNull();
  });

  it("a grid where every service has an image tops each card with it", async () => {
    const doc = await page(siteWith([{ ...SERVICES, items: ALL_PICTURED }]));
    const cards = [
      ...(doc.getElementById("services")?.querySelectorAll("li") ?? []),
    ];

    expect(cards).toHaveLength(2);
    for (const card of cards) {
      expect(card.firstElementChild?.tagName).toBe("IMG");
    }
  });

  it("a list shows no service images, even when every service has one", async () => {
    const doc = await page(
      siteWith([{ ...SERVICES, layout: "list", items: ALL_PICTURED }]),
    );

    expect(doc.getElementById("services")?.querySelector("img")).toBeNull();
  });

  it("the area and hours section leaves out the areas when there are none", async () => {
    const site = siteWith([AREAS]);
    site.business.service_areas = [];

    const doc = await page(site);
    const section = doc.getElementById("area-hours");

    expect(
      [...(section?.querySelectorAll("h2, h3") ?? [])].map((heading) =>
        text(heading),
      ),
    ).toEqual(["Opening hours"]);
  });
});

describe("the first image to load", () => {
  const full = loadSample("full");
  const samples = [
    ["full", full],
    ["full in its other layouts", withOtherLayouts(full)],
  ] as const;

  it.each(samples)(
    "is the hero's alone, with high priority: %s",
    async (_label, site) => {
      const doc = await page(site);
      const images = [...doc.querySelectorAll("img")];
      const eager = images.filter(
        (image) => image.getAttribute("loading") !== "lazy",
      );

      expect(images.length).toBeGreaterThan(1);
      expect(eager).toHaveLength(1);
      expect(eager[0]?.closest("section")?.id).toBe("hero");
      expect(eager[0]?.getAttribute("loading")).toBe("eager");
      expect(eager[0]?.getAttribute("fetchpriority")).toBe("high");
      for (const image of images.filter((image) => image !== eager[0])) {
        expect(image.hasAttribute("fetchpriority")).toBe(false);
      }
    },
  );

  it("is no image when the hero is not the first visible section", async () => {
    const doc = await page(siteWith([ABOUT, HERO]));

    for (const image of doc.querySelectorAll("img")) {
      expect(image.getAttribute("loading")).toBe("lazy");
    }
  });
});

describe("text over an image", () => {
  const backdrops = SECTIONS.flatMap((section) =>
    LAYOUTS[section.type].map(
      (layout) => [section.type, layout, section] as const,
    ),
  );

  it.each(backdrops)(
    "%s (%s) puts any text over its image on a solid panel",
    async (_type, layout, section) => {
      const doc = await page(siteWith([{ ...section, layout } as Section]));

      for (const panel of doc.querySelectorAll("[data-panel]")) {
        const spec =
          PANELS[panel.getAttribute("data-panel") as keyof typeof PANELS];
        const frame = panel.parentElement;
        const classes = panel.getAttribute("class")?.split(" ") ?? [];

        // The frame holds the picture and the panel, and nothing else.
        expect(
          [...(frame?.children ?? [])].map((child) => child.tagName).sort(),
        ).toEqual(["DIV", "IMG"]);
        // The panel is drawn in its spec's colours, with no opacity modifier.
        for (const name of spec.className.split(" ")) {
          expect(
            classes.includes(name) || classes.includes(`md:${name}`),
            name,
          ).toBe(true);
        }
        expect(
          classes.filter((name) => /^(md:)?bg-[a-z-]+\//.test(name)),
        ).toEqual([]);
      }
    },
  );

  it("is used by the hero (centered) and both band layouts with an image", async () => {
    const doc = await page(
      siteWith([
        { ...HERO, layout: "centered" },
        CTA,
        { ...CTA, id: "cta-inset", layout: "inset" },
      ]),
    );

    expect(
      [...doc.querySelectorAll("[data-panel]")].map(
        (panel) =>
          `${panel.closest("section")?.id ?? ""}: ${panel.getAttribute("data-panel") ?? ""}`,
      ),
    ).toEqual(["hero: background", "cta: primary", "cta-inset: surface"]);
  });
});

describe("the footer", () => {
  it("lists the opening hours in two aligned columns", async () => {
    const doc = await page(loadSample("full"));
    const hours = doc.querySelector("footer dl");

    expect(hours?.className).toContain("grid grid-cols-label");
    expect(
      [...(hours?.querySelectorAll("dd") ?? [])][0]?.querySelectorAll("span"),
    ).toHaveLength(2);
  });
});
