// @vitest-environment jsdom
/**
 * Section behaviour: each section type in both layouts and every theme,
 * placeholders in each fillable field, hidden sections, empty optional
 * fields, which image loads first, how text sits over an image, and the
 * rules particular to reviews, gallery videos, the quote form, the booking
 * embed and the FAQ accordion. The
 * page-wide rules (one h1, heading order, tokens only, tap targets, no
 * script, axe-core) run over both layouts in `render.test.ts` and
 * `a11y.test.ts`.
 */
import type {
  AboutSection,
  BookingSection,
  CtaBandSection,
  FaqSection,
  GallerySection,
  HeroSection,
  QuoteFormSection,
  ReviewsSection,
  Section,
  ServiceAreaHoursSection,
  ServicesSection,
  SiteFile,
  ThemeId,
} from "@solise/site-types";
import { themes } from "@solise/site-types";
import { describe, expect, it } from "vitest";

import { PANELS } from "../blocks/backdrop.tsx";
import { LAYOUTS, withOtherLayouts } from "../layouts.ts";
import { UnpublishablePlaceholderError } from "../placeholders.ts";
import type { RenderMode } from "../context.tsx";
import {
  hiddenTextEscapingScroll,
  loadSample,
  render,
  THEME_IDS,
} from "../testing.tsx";
import { FIELD_BORDER } from "./quote-form.tsx";

const BOOKING_URL = "https://booking.example/fictional-falls-plumbing";
const LONG_REVIEW =
  "They came the same day.\nFixed the leak, cleaned up, and charged what they quoted: not a penny more. " +
  "I have never written a review this long, but 10 out of 10 would be too low.";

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
const REVIEWS: ReviewsSection = {
  id: "reviews",
  type: "reviews",
  layout: "carousel",
  heading: "What customers say",
  items: [
    {
      reviewer_name: "Alex Example",
      text: LONG_REVIEW,
      rating: 4,
      source: "google",
      source_url: "https://reviews.example/fictional-falls-plumbing/1",
    },
    {
      reviewer_name: "Jordan Example",
      text: "A fictional review, supplied by the client.",
      source: "client_provided",
    },
  ],
};
const GALLERY: GallerySection = {
  id: "gallery",
  type: "gallery",
  layout: "grid",
  heading: "Recent work",
  media_ids: ["drain-photo", "van-tour"],
};
const QUOTE: QuoteFormSection = {
  id: "quote",
  type: "quote_form",
  layout: "split",
  heading: "Ask for a quote",
  intro: "We reply within one working day.",
};
const BOOKING: BookingSection = {
  id: "booking",
  type: "booking",
  layout: "embed",
  heading: "Book a visit",
  intro: "Pick a time that suits you.",
};
const FAQ: FaqSection = {
  id: "faq",
  type: "faq",
  layout: "accordion",
  heading: "Questions",
  items: [
    {
      question: "Do you charge a call-out fee?",
      answer: "No.\n\nEvery job is priced before it starts.",
    },
    { question: "Is this a real business?", answer: "No. It is invented." },
  ],
};
const SECTIONS = [
  HERO,
  SERVICES,
  ABOUT,
  CTA,
  AREAS,
  REVIEWS,
  GALLERY,
  QUOTE,
  BOOKING,
  FAQ,
] as const;

/**
 * The minimal sample, which holds no placeholders, with the full sample's
 * media, two service areas, a booking URL and the given sections on its
 * home page.
 */
function siteWith(
  sections: readonly Section[],
  theme: ThemeId = "clean",
): SiteFile {
  const site = loadSample("minimal");
  site.media = loadSample("full").media ?? [];
  site.business.service_areas = ["Fictional Falls", "North Example"];
  site.business.booking_url = BOOKING_URL;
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
  reviews(section) {
    expect(
      [...section.querySelectorAll("blockquote")].map(
        (quote) => quote.textContent,
      ),
    ).toEqual([LONG_REVIEW, "A fictional review, supplied by the client."]);
    expect(text(section)).toContain("Alex Example");
    expect(text(section)).toContain("Rated 4 out of 5");
    expect(
      section.querySelector(
        'a[href="https://reviews.example/fictional-falls-plumbing/1"]',
      )?.textContent,
    ).toContain("Google");
    expect(text(section)).toContain("Provided by the business");
  },
  gallery(section) {
    expect(section.querySelector("li img")?.getAttribute("alt")).toBe(
      "A cleared outdoor drain",
    );
    expect(section.querySelector("li video")?.getAttribute("aria-label")).toBe(
      "A short tour of the fully stocked van",
    );
  },
  quote_form(section) {
    expect(text(section)).toContain("We reply within one working day.");
    expect(
      section.querySelector('form[data-solise-form="quote"]'),
    ).not.toBeNull();
    expect(text(section.querySelector("button[type=submit]"))).toBe(
      "Send request",
    );
  },
  booking(section) {
    expect(text(section)).toContain("Pick a time that suits you.");
    expect(section.querySelector(`a[href="${BOOKING_URL}"]`)).not.toBeNull();
  },
  faq(section) {
    expect(
      [...section.querySelectorAll("h3")].map((heading) => text(heading)),
    ).toEqual(["Do you charge a call-out fee?", "Is this a real business?"]);
    expect(
      [...section.querySelectorAll("p")].map((paragraph) => text(paragraph)),
    ).toEqual([
      "No.",
      "Every job is priced before it starts.",
      "No. It is invented.",
    ]);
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
  ["reviews heading", { ...REVIEWS, heading: placeholder("n") }, "heading"],
  ["gallery heading", { ...GALLERY, heading: placeholder("n") }, "heading"],
  ["quote form heading", { ...QUOTE, heading: placeholder("n") }, "heading"],
  ["quote form intro", { ...QUOTE, intro: placeholder("n") }, "intro"],
  ["booking heading", { ...BOOKING, heading: placeholder("n") }, "heading"],
  ["booking intro", { ...BOOKING, intro: placeholder("n") }, "intro"],
  ["faq heading", { ...FAQ, heading: placeholder("n") }, "heading"],
  [
    "a faq question",
    {
      ...FAQ,
      items: [
        { question: placeholder("n"), answer: "No." },
        ...FAQ.items.slice(1),
      ],
    },
    "items[0].question",
  ],
  [
    "a faq answer",
    {
      ...FAQ,
      items: [
        FAQ.items[0],
        { question: "Is this a real business?", answer: placeholder("n") },
      ],
    },
    "items[1].answer",
  ],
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

describe("a placeholder booking URL", () => {
  it.each(LAYOUTS.booking)(
    "shows a badge in place of the booking link in preview (%s)",
    async (layout) => {
      const site = siteWith([{ ...BOOKING, layout }]);
      site.business.booking_url = placeholder("n");

      const booking = (await page(site)).getElementById("booking");

      expect(text(booking?.querySelector("[data-placeholder]") ?? null)).toBe(
        "Needs: n",
      );
      expect(booking?.querySelector("a, iframe")).toBeNull();
    },
  );

  it("stops a publish, naming its location", async () => {
    const site = siteWith([BOOKING]);
    site.business.booking_url = placeholder("n");

    await expect(render(site, "", "publish")).rejects.toThrow(
      new UnpublishablePlaceholderError("business.booking_url", "n"),
    );
  });
});

describe("reviews", () => {
  it.each(LAYOUTS.reviews)(
    "shows each review's text in full and unchanged (%s)",
    async (layout) => {
      const doc = await page(siteWith([{ ...REVIEWS, layout }]));
      const quotes = [...doc.querySelectorAll("#reviews blockquote")];

      expect(quotes.map((quote) => quote.textContent)).toEqual(
        REVIEWS.items.map((review) => review.text),
      );
      // Nothing may clamp, clip or shorten the text.
      for (const element of doc.querySelectorAll("#reviews *")) {
        expect(element.getAttribute("class") ?? "").not.toMatch(
          /line-clamp|truncate|text-ellipsis|overflow-hidden|max-h-/,
        );
      }
    },
  );

  it.each(LAYOUTS.reviews)(
    "shows no summary figure: no average, count or total (%s)",
    async (layout) => {
      const ratings = [5, 4, 4, 2];
      const items = ratings.map((rating, index) => ({
        reviewer_name: `Reviewer ${"ABCD".charAt(index)}`,
        text: "An invented review.",
        rating,
        source: "google" as const,
      })) as unknown as ReviewsSection["items"];
      const doc = await page(siteWith([{ ...REVIEWS, layout, items }]));

      // The only figures on the page's main part are each review's own
      // rating; the average (3.75, 3.8), the count (4) as a figure of
      // reviews, and the total (15) appear nowhere.
      const main = text(doc.querySelector("main"));
      const figures = main.match(/\d+(\.\d+)?/g) ?? [];
      expect(figures).toEqual(
        ratings.flatMap((rating) => [String(rating), "5"]),
      );
      expect(main).not.toMatch(/average|reviews? in total|based on/i);
    },
  );

  it.each(LAYOUTS.reviews)(
    "hides the stars from screen readers and says the rating in words (%s)",
    async (layout) => {
      const doc = await page(siteWith([{ ...REVIEWS, layout }]));
      const first = doc.querySelector("#reviews li");
      const stars = first?.querySelector('[aria-hidden="true"]');

      // Five star icons, the first four filled.
      expect(
        [...(stars?.querySelectorAll('svg[data-icon="star"]') ?? [])].map(
          (star) => star.getAttribute("fill"),
        ),
      ).toEqual([
        "currentColor",
        "currentColor",
        "currentColor",
        "currentColor",
        "none",
      ]);
      expect(stars?.textContent).toBe("");
      expect(text(first?.querySelector(".sr-only") ?? null)).toBe(
        "Rated 4 out of 5",
      );
    },
  );

  it.each(LAYOUTS.reviews)(
    "a review without a rating has no stars and no gap for them (%s)",
    async (layout) => {
      const doc = await page(siteWith([{ ...REVIEWS, layout }]));
      const unrated = doc.querySelectorAll("#reviews li")[1];

      expect(unrated?.textContent).not.toMatch(/Rated/);
      expect(unrated?.querySelector('svg[data-icon="star"]')).toBeNull();
      expect(unrated?.querySelector('[aria-hidden="true"]')).toBeNull();
      expect(unrated?.querySelector("figure")?.firstElementChild?.tagName).toBe(
        "BLOCKQUOTE",
      );
    },
  );

  it("links the source to the original review only when its address is set", async () => {
    const doc = await page(siteWith([REVIEWS]));
    const [linked, plain] = [...doc.querySelectorAll("#reviews figcaption")];

    expect(linked?.querySelector("a")?.getAttribute("href")).toBe(
      "https://reviews.example/fictional-falls-plumbing/1",
    );
    expect(plain?.querySelector("a")).toBeNull();
    expect(
      [...(plain?.children ?? [])].map((element) => element.textContent),
    ).toEqual(["Jordan Example", "Provided by the business"]);
  });

  it("the carousel is a focusable, named region that scrolls and snaps, with no buttons", async () => {
    const doc = await page(siteWith([REVIEWS]));
    const region = doc.querySelector("#reviews [role=region]");

    expect(region?.getAttribute("tabindex")).toBe("0");
    expect(region?.getAttribute("aria-label")).toBe(
      "Customer reviews: scroll sideways for more",
    );
    expect(region?.className).toContain("snap-x");
    expect(region?.className).toContain("overflow-x-auto");
    expect(region?.className).not.toMatch(/outline-none|outline-0/);
    for (const card of region?.querySelectorAll("li") ?? []) {
      expect(card.className).toContain("w-5/6 shrink-0 snap-start");
    }
    expect(doc.querySelector("#reviews button")).toBeNull();
  });

  it("the carousel holds its cards' hidden text, so off-screen cards cannot widen the page", async () => {
    const doc = await page(siteWith([REVIEWS]));
    const region = doc.querySelector("#reviews [role=region]");

    // Each card has hidden text: the rating in words, the link's purpose.
    expect(region?.querySelectorAll(".sr-only").length).toBeGreaterThan(1);
    expect(region?.classList.contains("relative")).toBe(true);
    expect(hiddenTextEscapingScroll(doc)).toEqual([]);
  });

  it("the check for escaping hidden text catches a scroll row that is not positioned", () => {
    const doc = parse(
      '<div class="overflow-x-auto"><ul><li><span class="sr-only">Rated 5 out of 5</span></li></ul></div>' +
        '<div class="overflow-x-auto"><ul><li class="relative"><span class="sr-only">held</span></li></ul></div>' +
        '<div class="relative"><div class="overflow-x-auto"><span class="sr-only">outside is too far</span></div></div>',
    );

    expect(hiddenTextEscapingScroll(doc)).toEqual([
      '"Rated 5 out of 5" in <div class="overflow-x-auto">',
      '"outside is too far" in <div class="overflow-x-auto">',
    ]);
  });

  it("the grid is not a scrolling region", async () => {
    const doc = await page(siteWith([{ ...REVIEWS, layout: "grid" }]));

    expect(doc.querySelector("#reviews [role=region]")).toBeNull();
    expect(doc.querySelector("#reviews ul")?.className).toContain(
      "md:grid-cols-2",
    );
  });
});

describe("gallery", () => {
  it.each(LAYOUTS.gallery)(
    "a video has controls and a poster, loads nothing, and never plays or repeats by itself (%s)",
    async (layout) => {
      const doc = await page(siteWith([{ ...GALLERY, layout }]));
      const videos = [...doc.querySelectorAll("video")];

      expect(videos).toHaveLength(1);
      for (const video of videos) {
        expect(video.hasAttribute("controls")).toBe(true);
        expect(video.getAttribute("preload")).toBe("none");
        expect(video.hasAttribute("playsinline")).toBe(true);
        expect(video.hasAttribute("autoplay")).toBe(false);
        expect(video.hasAttribute("loop")).toBe(false);
        expect(video.getAttribute("poster")).toMatch(/^data:image/);
        expect(video.getAttribute("width")).toBe("1920");
        expect(video.getAttribute("height")).toBe("1080");
      }
    },
  );

  it("no video on either sample page plays or repeats by itself", async () => {
    const full = loadSample("full");
    for (const site of [full, withOtherLayouts(full)]) {
      for (const { slug } of site.pages) {
        const doc = await page(site, "preview", slug);
        expect(doc.querySelector("video[autoplay], video[loop]")).toBeNull();
      }
    }
  });

  it("a video without a poster or description has neither attribute", async () => {
    const site = siteWith([GALLERY]);
    site.media = (site.media ?? []).map((asset) =>
      asset.kind === "video" ? { ...asset, poster_id: null, alt: null } : asset,
    );

    const video = (await page(site)).querySelector("video");

    expect(video?.hasAttribute("poster")).toBe(false);
    expect(video?.hasAttribute("aria-label")).toBe(false);
  });

  it.each(LAYOUTS.gallery)("images are lazy (%s)", async (layout) => {
    const doc = await page(siteWith([{ ...GALLERY, layout }]));

    expect(doc.querySelector("#gallery img")?.getAttribute("loading")).toBe(
      "lazy",
    );
  });

  it("the grid crops every tile to 4:3; masonry keeps each shape", async () => {
    const grid = await page(siteWith([GALLERY]));
    const masonry = await page(siteWith([{ ...GALLERY, layout: "masonry" }]));

    for (const tile of grid.querySelectorAll("#gallery li > *")) {
      expect(tile.className).toContain("aspect-4/3 w-full");
      expect(tile.className).toContain("object-cover");
    }
    expect(masonry.querySelector("#gallery ul")?.className).toContain(
      "columns-2",
    );
    for (const tile of masonry.querySelectorAll("#gallery li > *")) {
      expect(tile.className).not.toMatch(/aspect-|object-cover/);
    }
  });

  it.each(LAYOUTS.gallery)(
    "without a heading keeps one for screen readers (%s)",
    async (layout) => {
      const doc = await page(siteWith([{ ...GALLERY, layout, heading: null }]));
      const heading = doc.getElementById("gallery-heading");

      expect(text(heading)).toBe("Gallery");
      expect(heading?.className).toBe("sr-only");
    },
  );
});

describe("quote form", () => {
  const FIELDS = [
    ["name", "INPUT", "text", "name", true, "Name (required)"],
    ["phone", "INPUT", "tel", "tel", true, "Phone (required)"],
    ["email", "INPUT", "email", "email", false, "Email (optional)"],
    [
      "message",
      "TEXTAREA",
      null,
      null,
      true,
      "What do you need help with? (required)",
    ],
  ] as const;

  describe.each(LAYOUTS.quote_form)("%s", (layout) => {
    it.each(FIELDS)(
      "the %s field has a visible label, the right type and autocomplete",
      async (name, tag, type, autocomplete, required, label) => {
        const doc = await page(siteWith([{ ...QUOTE, layout }]));
        const field = doc.querySelector(`#quote [name="${name}"]`);

        expect(field?.tagName).toBe(tag);
        expect(field?.getAttribute("type")).toBe(type);
        expect(field?.getAttribute("autocomplete")).toBe(autocomplete);
        expect(field?.hasAttribute("required")).toBe(required);
        const labelElement = doc.querySelector(
          `#quote label[for="${field?.id ?? ""}"]`,
        );
        expect(text(labelElement)).toBe(label);
        expect(labelElement?.className).not.toContain("sr-only");
        expect(field?.className).toContain("min-h-tap min-w-tap");
      },
    );

    it("posts nowhere yet, and carries the hook task 4.5 wires", async () => {
      const doc = await page(siteWith([{ ...QUOTE, layout }]));
      const form = doc.querySelector("#quote form");

      expect(form?.getAttribute("method")).toBe("post");
      expect(form?.hasAttribute("action")).toBe(false);
      expect(form?.getAttribute("data-solise-form")).toBe("quote");
      expect(form?.hasAttribute("novalidate")).toBe(false);
    });

    it("has exactly the four fields, the honeypot and the submit button", async () => {
      const doc = await page(siteWith([{ ...QUOTE, layout }]));
      const controls = [
        ...doc.querySelectorAll("#quote input, #quote textarea, #quote button"),
      ].map((control) => control.getAttribute("name") ?? control.tagName);

      expect(controls).toEqual([
        "name",
        "phone",
        "email",
        "message",
        "referral_code",
        "BUTTON",
      ]);
    });

    it("hides the honeypot from people, screen readers and the tab order", async () => {
      const doc = await page(siteWith([{ ...QUOTE, layout }]));
      const honeypot = doc.querySelector('#quote [name="referral_code"]');
      const wrapper = honeypot?.parentElement;

      expect(wrapper?.hasAttribute("hidden")).toBe(true);
      expect(wrapper?.getAttribute("aria-hidden")).toBe("true");
      expect(honeypot?.getAttribute("tabindex")).toBe("-1");
      expect(honeypot?.getAttribute("autocomplete")).toBe("off");
      expect(honeypot?.hasAttribute("required")).toBe(false);
    });
  });

  it("gives two forms on one page different field ids", async () => {
    const doc = await page(
      siteWith([QUOTE, { ...QUOTE, id: "quote-2", layout: "centered" }]),
    );
    const ids = [...doc.querySelectorAll("form [id]")].map(
      (element) => element.id,
    );

    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(10);
  });

  it("draws field borders in a colour with 3:1 against the page, in every theme", () => {
    function luminance(hex: string): number {
      const channels = [1, 3, 5].map((start) => {
        const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
        return value <= 0.03928
          ? value / 12.92
          : ((value + 0.055) / 1.055) ** 2.4;
      }) as [number, number, number];
      return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    }
    function contrast(first: string, second: string): number {
      const [light, dark] = [luminance(first), luminance(second)].sort(
        (a, b) => b - a,
      ) as [number, number];
      return (light + 0.05) / (dark + 0.05);
    }

    for (const id of THEME_IDS) {
      const { colours } = themes[id];
      expect(
        contrast(colours[FIELD_BORDER], colours.background),
        id,
      ).toBeGreaterThanOrEqual(3);
    }
  });

  it("uses that colour for every field's border", async () => {
    const doc = await page(siteWith([QUOTE]));

    for (const field of doc.querySelectorAll(
      "#quote input:not([tabindex]), #quote textarea",
    )) {
      expect(field.className).toContain(
        `border-${FIELD_BORDER.replace("_", "-")} bg-background`,
      );
    }
  });
});

describe("booking", () => {
  it("the embed is a titled, lazy frame, never sandboxed, with the new-tab link under it", async () => {
    const doc = await page(siteWith([BOOKING]));
    const frame = doc.querySelector("#booking iframe");
    const link = frame?.nextElementSibling;

    expect(frame?.getAttribute("src")).toBe(BOOKING_URL);
    expect(frame?.getAttribute("title")).toBe(
      "Online booking for Fictional Falls Plumbing Co.",
    );
    expect(frame?.getAttribute("loading")).toBe("lazy");
    expect(frame?.hasAttribute("sandbox")).toBe(false);
    expect(frame?.className).toContain("min-h-embed");
    expect(link?.tagName).toBe("A");
    expect(text(link ?? null)).toBe("Open booking in a new tab");
    expect(link?.getAttribute("href")).toBe(BOOKING_URL);
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link?.className).not.toContain("sr-only");
  });

  it("every embed on the sample pages has the fallback link", async () => {
    const site = withOtherLayouts(loadSample("full"));
    const doc = await page(site, "preview", "contact");
    const frames = [...doc.querySelectorAll("iframe")];

    expect(frames).toHaveLength(1);
    for (const frame of frames) {
      expect(text(frame.nextElementSibling)).toBe("Open booking in a new tab");
    }
  });

  it("the button layout is one button to the booking page, with no frame", async () => {
    const doc = await page(siteWith([{ ...BOOKING, layout: "button" }]));
    const booking = doc.getElementById("booking");

    expect(booking?.querySelector("iframe")).toBeNull();
    const link = booking?.querySelector("a");
    expect(link?.getAttribute("href")).toBe(BOOKING_URL);
    expect(link?.className).toContain("bg-button-background");
    expect(text(link ?? null)).toBe("Book online");
  });
});

describe("faq", () => {
  it("accordion items are closed by default, with the question in the summary", async () => {
    const doc = await page(siteWith([{ ...HERO, media_id: null }, FAQ]));
    const items = [...doc.querySelectorAll("#faq details")];

    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(item.hasAttribute("open")).toBe(false);
      const summary = item.firstElementChild;
      expect(summary?.tagName).toBe("SUMMARY");
      expect(summary?.firstElementChild?.tagName).toBe("H3");
      expect(summary?.className).toContain("disclosure");
      const marker = summary?.querySelector('svg[data-icon="chevron-down"]');
      expect(marker?.getAttribute("aria-hidden")).toBe("true");
      expect(marker?.getAttribute("class")).toContain("disclosure-marker");
      expect(summary?.className).toContain("min-h-tap min-w-tap");
      expect(item.querySelector(":scope > div > p")).not.toBeNull();
    }
  });

  it("two columns show every answer, with no accordion", async () => {
    const doc = await page(
      siteWith([
        { ...HERO, media_id: null },
        { ...FAQ, layout: "two_column" },
      ]),
    );

    expect(doc.querySelector("#faq details")).toBeNull();
    expect(doc.querySelector("#faq ul")?.className).toContain("md:grid-cols-2");
    expect(doc.querySelectorAll("#faq li h3")).toHaveLength(2);
    expect(doc.querySelectorAll("#faq li p")).toHaveLength(3);
  });
});

describe("every section type in the schema", () => {
  /** Markup only that type's component produces. */
  const OWN: Readonly<Record<Section["type"], string>> = {
    hero: "h1 ~ a, h1 ~ p",
    services: "li h3",
    about: "img",
    reviews: "figure blockquote",
    gallery: "li video",
    service_area_hours: "dl",
    cta_band: "h2 ~ a",
    quote_form: "form[data-solise-form]",
    booking: "iframe",
    faq: "details",
  };

  it.each(Object.keys(LAYOUTS) as Section["type"][])(
    "%s renders through its own component",
    async (type) => {
      const section = SECTIONS.find((candidate) => candidate.type === type);
      expect(section, `no fixture for ${type}`).toBeDefined();
      const sections: Section[] =
        type === "hero" || section === undefined
          ? [HERO]
          : [{ ...HERO, media_id: null }, section];

      const doc = await page(siteWith(sections), "publish");

      expect(
        doc.getElementById(section?.id ?? "")?.querySelector(OWN[type]),
        type,
      ).not.toBeNull();
    },
  );
});

describe("grids on wide screens", () => {
  const service = (index: number) => ({ name: `Service ${String(index + 1)}` });
  const review = (index: number) => ({
    reviewer_name: `Reviewer ${String(index + 1)}`,
    text: "An invented review.",
    source: "client_provided" as const,
  });
  const many = <T>(count: number, make: (index: number) => T): T[] =>
    Array.from({ length: count }, (_, index) => make(index));

  it.each([
    [1, "md:w-1/2", 0, 0],
    [2, "md:grid-cols-2", 0, 0],
    [3, "lg:grid-cols-6", 1, 0],
    [4, "md:grid-cols-2", 0, 0],
    [5, "lg:grid-cols-6", 1, 1],
    [6, "lg:grid-cols-6", 0, 0],
    [7, "lg:grid-cols-6", 1, 1],
    [9, "lg:grid-cols-6", 1, 0],
  ])(
    "the services grid with %i items uses %s",
    async (count, expected, centredFromMd, centredFromLg) => {
      const items = many(count, service) as unknown as ServicesSection["items"];
      const doc = await page(siteWith([{ ...SERVICES, items }]));
      const list = doc.querySelector("#services ul");

      expect(list?.className).toContain(expected);
      // Four items stay at two columns: two rows of two.
      expect(list?.className.includes("lg:grid-cols-6")).toBe(
        expected === "lg:grid-cols-6",
      );
      expect(list?.querySelectorAll(":scope > li")).toHaveLength(count);
      // A short last row starts part-way in, which centres it.
      // The same between md and lg, in rows of two, for a lone last card.
      expect(
        list?.querySelectorAll(':scope > li[class*="md:col-start-2"]'),
      ).toHaveLength(centredFromMd);
      expect(
        [
          ...(list?.querySelectorAll(':scope > li[class*="lg:col-start-"]') ??
            []),
        ].filter((card) => !card.className.includes("lg:col-start-auto")),
      ).toHaveLength(centredFromLg);
    },
  );

  it.each([
    [2, false],
    [3, true],
    [4, true],
    [6, true],
  ])(
    "the reviews grid with %i reviews has three columns: %s",
    async (count, three) => {
      const items = many(count, review) as unknown as ReviewsSection["items"];
      const doc = await page(siteWith([{ ...REVIEWS, layout: "grid", items }]));
      const list = doc.querySelector("#reviews ul");

      expect(list?.className.includes("lg:grid-cols-6")).toBe(three);
      expect(list?.className).toContain(
        three ? "md:grid-cols-4" : "md:grid-cols-2",
      );
    },
  );

  it.each([
    [2, "md:shrink md:flex-1"],
    [3, "lg:flex-1"],
    [4, "lg:w-2/7"],
    [8, "lg:w-2/7"],
  ])(
    "a carousel of %i reviews fills the row or ends part-way through a card (%s)",
    async (count, expected) => {
      const items = many(count, review) as unknown as ReviewsSection["items"];
      const doc = await page(siteWith([{ ...REVIEWS, items }]));

      for (const card of doc.querySelectorAll("#reviews [role=region] li")) {
        // On phones a card is always five sixths wide: the next one peeks in.
        expect(card.className).toContain("w-5/6 shrink-0 snap-start");
        expect(card.className).toContain(expected);
      }
    },
  );

  it.each(
    LAYOUTS.gallery.flatMap((layout) => [
      [layout, 3, false] as const,
      [layout, 7, false] as const,
      [layout, 8, true] as const,
      [layout, 12, true] as const,
    ]),
  )(
    "the gallery %s with %i items takes a fourth column: %s",
    async (layout, count, four) => {
      const media_ids = many(
        count,
        () => "drain-photo",
      ) as unknown as GallerySection["media_ids"];
      const doc = await page(siteWith([{ ...GALLERY, layout, media_ids }]));
      const list = doc.querySelector("#gallery ul");
      const [three, fourth] =
        layout === "grid"
          ? ["md:grid-cols-3", "lg:grid-cols-4"]
          : ["md:columns-3", "lg:columns-4"];

      expect(list?.className).toContain(three);
      expect(list?.className.includes(fourth)).toBe(four);
    },
  );

  it("the two-column faq stays at two", async () => {
    const doc = await page(siteWith([{ ...FAQ, layout: "two_column" }]));

    expect(doc.querySelector("#faq ul")?.className).toContain("md:grid-cols-2");
    expect(doc.querySelector("#faq ul")?.className).not.toContain("lg:");
  });
});

describe("section rhythm", () => {
  it("alternates tones by position, and gives cards the other tone", async () => {
    const doc = await page(
      siteWith([
        { ...HERO, media_id: null },
        SERVICES,
        { ...REVIEWS, layout: "grid" },
        { ...FAQ, layout: "two_column" },
      ]),
    );
    const tone = (id: string) =>
      doc.getElementById(id)?.getAttribute("data-tone");

    expect(["hero", "services", "reviews", "faq"].map(tone)).toEqual([
      "background",
      "surface",
      "background",
      "surface",
    ]);
    expect(doc.querySelector("#services li")?.className).toContain(
      "bg-background",
    );
    expect(doc.querySelector("#reviews figure")?.className).toContain(
      "bg-surface",
    );
    expect(doc.querySelector("#faq li")?.className).toContain("bg-background");
  });

  it("gives a section the other tone when it moves one place", async () => {
    const doc = await page(
      siteWith([{ ...HERO, media_id: null }, ABOUT, SERVICES]),
    );

    expect(doc.getElementById("services")?.getAttribute("data-tone")).toBe(
      "background",
    );
    expect(doc.querySelector("#services li")?.className).toContain(
      "bg-surface",
    );
  });

  it("leaves a call to action band out of the count, and skips hidden sections", async () => {
    const doc = await page(
      siteWith([
        { ...HERO, media_id: null },
        CTA,
        { ...ABOUT, hidden: true },
        SERVICES,
        { ...CTA, id: "cta-2", layout: "inset" },
        FAQ,
      ]),
    );
    const tones = [...doc.querySelectorAll("main > section")].map(
      (section) => `${section.id}: ${section.getAttribute("data-tone") ?? ""}`,
    );

    expect(tones).toEqual([
      "hero: background",
      "cta: band",
      "services: surface",
      "cta-2: band",
      "faq: background",
    ]);
  });
});

describe("layouts that centre their content on wide screens", () => {
  it.each([
    [
      "about stacked",
      { ...ABOUT, layout: "stacked" },
      "#about .mx-auto.md\\:w-2\\/3 > img",
    ],
    [
      "about without an image",
      { ...ABOUT, image_id: null },
      "#about .mx-auto.md\\:w-2\\/3 > div > h2",
    ],
    ["faq accordion", FAQ, "#faq .mx-auto.md\\:w-2\\/3 > .text-center > h2"],
    [
      "services list",
      { ...SERVICES, layout: "list" },
      "#services .mx-auto.md\\:w-2\\/3 ul",
    ],
    [
      "quote form centered",
      { ...QUOTE, layout: "centered" },
      "#quote .mx-auto.lg\\:w-1\\/2 > form",
    ],
    [
      "booking button",
      { ...BOOKING, layout: "button" },
      "#booking .mx-auto.text-center a",
    ],
    [
      "areas and hours stacked",
      { ...AREAS, layout: "stacked" },
      "#area-hours .mx-auto.md\\:w-1\\/2 dl",
    ],
  ] as const)("%s", async (_label, section, selector) => {
    const doc = await page(siteWith([{ ...HERO, media_id: null }, section]));

    expect(doc.querySelector(selector), selector).not.toBeNull();
  });

  it("caps the about split image at 3:2 from md up", async () => {
    const doc = await page(siteWith([ABOUT]));

    expect(doc.querySelector("#about img")?.className).toContain(
      "aspect-4/3 w-full rounded-large object-cover md:aspect-3/2",
    );
  });
});
