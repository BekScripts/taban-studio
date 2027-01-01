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
  HighlightsSection,
  LocationSection,
  PriceListSection,
  QuoteFormSection,
  ReviewsSection,
  Section,
  ServiceAreaHoursSection,
  ServicesSection,
  SiteFile,
  TeamSection,
  BeforeAfterSection,
  ThemeId,
  VideoSection,
} from "@taban/site-types";
import { themes } from "@taban/site-types";
import { describe, expect, it } from "vitest";

import { PANELS } from "../blocks/backdrop.tsx";
import { themeVariables } from "../theme.ts";
import { LAYOUTS, withLayoutsShifted, withOtherLayouts } from "../layouts.ts";
import { MAPS_SEARCH } from "../format.ts";
import { actionLabel, personBookingLabel } from "../labels.ts";
import { UnpublishablePlaceholderError } from "../placeholders.ts";
import type { RenderMode } from "../context.tsx";
import {
  hiddenTextEscapingScroll,
  loadSample,
  render,
  THEME_IDS,
} from "../testing.tsx";
import { masonryColumns } from "./gallery.tsx";
import { FIELD_BORDER } from "./quote-form.tsx";
import { initials } from "./team.tsx";
import { providerName } from "./video.tsx";
import { posterSrc } from "../blocks/video.tsx";
import { buildCss, classNamesIn } from "../css/build.ts";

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
const HIGHLIGHTS: HighlightsSection = {
  id: "highlights",
  type: "highlights",
  layout: "strip",
  heading: "Why people call us",
  items: [
    {
      label: "Same-day visits",
      detail: "Call before 10 AM and we come the same day.",
      icon: "clock",
    },
    { label: "Prices agreed first", detail: "One price for the whole job." },
    { label: "We tidy up after ourselves", icon: "sparkles" },
  ],
};
const LOCATION: LocationSection = {
  id: "find-us",
  type: "location",
  layout: "split",
  heading: "Find the workshop",
  intro: "Drop in during opening hours.",
  notes: "Two parking spaces at the front.",
  image_id: "van-photo",
};
const PRICES: PriceListSection = {
  id: "prices",
  type: "price_list",
  layout: "columns",
  heading: "Prices",
  intro: "Fixed prices for the jobs we do most.",
  groups: [
    {
      name: "Call-outs",
      note: "Weekdays only.",
      items: [
        {
          name: "First hour",
          description: "Includes travel.",
          price: "$85",
          duration: "60 min",
        },
        { name: "Each extra hour", price: "$60" },
      ],
    },
    { name: "Fitting", items: [{ name: "Outside tap", price: "from $120" }] },
  ],
};
const TEAM: TeamSection = {
  id: "team",
  type: "team",
  layout: "grid",
  heading: "Who you'll meet",
  intro: "Three people answer the phone and do the work.",
  members: [
    {
      name: "Ada Inventa",
      role: "Owner and plumber",
      bio: "Takes most of the call-outs.",
      photo_id: "member-ada",
    },
    { name: "Bo Madeup", role: "Apprentice plumber", photo_id: "member-bo" },
    {
      name: "Cy Notreal",
      role: "Office manager",
      bio: "Books the visits.",
      photo_id: "team-photo",
    },
  ],
};
const VIDEO: VideoSection = {
  id: "video",
  type: "video",
  layout: "wide",
  heading: "See inside the van",
  text: "A short tour of everything we carry.",
  source: { kind: "file", media_id: "van-tour" },
};
const YOUTUBE = "https://www.youtube.com/watch?v=FICTIONAL01";
const VIDEO_LINK: VideoSection = {
  ...VIDEO,
  id: "video-link",
  source: { kind: "link", url: YOUTUBE, poster_id: "drain-photo" },
};
const BEFORE_AFTER: BeforeAfterSection = {
  id: "results",
  type: "before_after",
  layout: "side_by_side",
  heading: "Before and after",
  intro: "Jobs photographed by the customer.",
  pairs: [
    {
      before_id: "drain-photo",
      after_id: "van-photo",
      caption: "A blocked drain cleared and jetted.",
      before_alt: "The drain before: blocked with leaves",
    },
    {
      before_id: "team-photo",
      after_id: "drain-photo",
      caption: "A leaking outside tap replaced.",
    },
  ],
};
const SECTIONS = [
  HERO,
  BEFORE_AFTER,
  VIDEO,
  TEAM,
  LOCATION,
  PRICES,
  HIGHLIGHTS,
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
const ADDRESS = {
  street: "1 Example Lane",
  city: "Fictional Falls",
  region: "Example State",
  postal_code: "00000",
  country: "US",
};

function siteWith(
  sections: readonly Section[],
  theme: ThemeId = "clean",
): SiteFile {
  const site = loadSample("minimal");
  site.media = loadSample("full").media ?? [];
  site.business.service_areas = ["Fictional Falls", "North Example"];
  // It both visits customers and has a workshop they can come to, so every
  // section, including location, can be drawn for it.
  site.business.serves = "both";
  site.business.address = ADDRESS;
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
  before_after(section) {
    const pairs = [...section.querySelectorAll("[data-ba-pair]")];
    expect(pairs).toHaveLength(2);
    for (const pair of pairs) {
      expect(
        [...pair.querySelectorAll("figure figcaption")].map((label) =>
          text(label),
        ),
      ).toEqual(["Before", "After"]);
      expect(pair.querySelectorAll("figure img")).toHaveLength(2);
    }
    expect(
      [...section.querySelectorAll("[data-ba-caption]")].map((line) =>
        text(line),
      ),
    ).toEqual([
      "Before and after: A blocked drain cleared and jetted.",
      "Before and after: A leaking outside tap replaced.",
    ]);
  },
  video(section) {
    expect(text(section)).toContain("A short tour of everything we carry.");
    const video = section.querySelector("video");
    expect(video?.hasAttribute("controls")).toBe(true);
    expect(video?.getAttribute("preload")).toBe("none");
    expect(
      video?.querySelector('track[kind="captions"]')?.getAttribute("srclang"),
    ).toBe("en");
  },
  team(section) {
    const members = [...section.querySelectorAll("[data-team-member]")];
    expect(members.map((member) => text(member.querySelector("h3")))).toEqual([
      "Ada Inventa",
      "Bo Madeup",
      "Cy Notreal",
    ]);
    expect(text(section)).toContain("Office manager");
    expect(text(section)).toContain("Books the visits.");
    expect(section.querySelectorAll("img")).toHaveLength(3);
  },
  location(section) {
    expect(text(section)).toContain("1 Example Lane");
    expect(text(section)).toContain("Get directions");
    expect(section.querySelector('a[href="tel:+15555550142"]')).not.toBeNull();
    expect(section.querySelectorAll("dt")).toHaveLength(7);
    expect(text(section)).toContain("Two parking spaces at the front.");
  },
  price_list(section) {
    expect(
      [...section.querySelectorAll("[data-price]")].map((price) => text(price)),
    ).toEqual(["$85", "$60", "from $120"]);
    expect(text(section)).toContain("60 min");
    expect(text(section)).toContain("Includes travel.");
  },
  hero(section) {
    expect(text(section)).toContain(
      "Same-day visits across the fictional valley.",
    );
    expect(section.querySelector('a[href="tel:+15555550142"]')).not.toBeNull();
    expect(section.querySelector("img")?.getAttribute("alt")).toBe(
      "A white van with a fictional plumbing logo",
    );
  },
  highlights(section) {
    expect(
      [...section.querySelectorAll("li")].map((item) =>
        text(item.querySelector("span, h3")),
      ),
    ).toEqual([
      "Same-day visits",
      "Prices agreed first",
      "We tidy up after ourselves",
    ]);
    // Each item's own icon, or a tick for one that names none.
    expect(
      [...section.querySelectorAll("li > svg")].map((icon) =>
        icon.getAttribute("data-icon"),
      ),
    ).toEqual(["clock", "check", "sparkles"]);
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
      section.querySelector('form[data-taban-form="quote"]'),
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
  ["location heading", { ...LOCATION, heading: placeholder("n") }, "heading"],
  ["team heading", { ...TEAM, heading: placeholder("n") }, "heading"],
  [
    "before and after heading",
    { ...BEFORE_AFTER, heading: placeholder("n") },
    "heading",
  ],
  [
    "before and after intro",
    { ...BEFORE_AFTER, intro: placeholder("n") },
    "intro",
  ],
  [
    "a before and after caption",
    {
      ...BEFORE_AFTER,
      pairs: [
        BEFORE_AFTER.pairs[0],
        { ...BEFORE_AFTER.pairs[1], caption: placeholder("n") },
      ],
    } as BeforeAfterSection,
    "pairs[1].caption",
  ],
  ["video heading", { ...VIDEO, heading: placeholder("n") }, "heading"],
  ["video text", { ...VIDEO, text: placeholder("n") }, "text"],
  ["team intro", { ...TEAM, intro: placeholder("n") }, "intro"],
  ...(["name", "role", "bio"] as const).map(
    (field) =>
      [
        `a team member's ${field}`,
        {
          ...TEAM,
          members: [
            TEAM.members[0],
            { ...TEAM.members[1], [field]: placeholder("n") },
            TEAM.members[2],
          ],
        } as TeamSection,
        `members[1].${field}`,
      ] as const,
  ),
  ["location intro", { ...LOCATION, intro: placeholder("n") }, "intro"],
  ["location notes", { ...LOCATION, notes: placeholder("n") }, "notes"],
  ["price list heading", { ...PRICES, heading: placeholder("n") }, "heading"],
  [
    "a price group's name",
    {
      ...PRICES,
      groups: [
        { ...PRICES.groups[0], name: placeholder("n") },
        ...PRICES.groups.slice(1),
      ],
    } as PriceListSection,
    "groups[0].name",
  ],
  [
    "an item's price",
    {
      ...PRICES,
      groups: [
        {
          ...PRICES.groups[0],
          items: [{ name: "First hour", price: placeholder("n") }],
        },
        ...PRICES.groups.slice(1),
      ],
    } as unknown as PriceListSection,
    "groups[0].items[0].price",
  ],
  [
    "an item's duration",
    {
      ...PRICES,
      groups: [
        {
          ...PRICES.groups[0],
          items: [
            { name: "First hour", price: "$85", duration: placeholder("n") },
          ],
        },
        ...PRICES.groups.slice(1),
      ],
    } as unknown as PriceListSection,
    "groups[0].items[0].duration",
  ],
  ["hero heading", { ...HERO, heading: placeholder("n") }, "heading"],
  ["hero subheading", { ...HERO, subheading: placeholder("n") }, "subheading"],
  [
    "highlights heading",
    { ...HIGHLIGHTS, heading: placeholder("n") },
    "heading",
  ],
  [
    "a highlight's label",
    {
      ...HIGHLIGHTS,
      items: [{ label: placeholder("n") }, ...HIGHLIGHTS.items.slice(1)],
    } as HighlightsSection,
    "items[0].label",
  ],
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
      // Only a first-section cover plays a video, as a background, and it
      // stays hidden until the hero video script plays it.
      expect(doc.querySelector("video:not([data-hero-video])")).toBeNull();
      expect(doc.querySelector("video[data-hero-video]") !== null).toBe(
        layout === "cover",
      );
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
  it("lists the opening hours in two aligned columns from md, and in rows that may wrap on phones", async () => {
    const doc = await page(loadSample("full"));
    const hours = doc.querySelector("footer dl");
    const rows = [...(hours?.children ?? [])];

    expect(hours?.className).toContain("md:grid md:grid-cols-label");
    expect(rows).toHaveLength(7);
    for (const row of rows) {
      // A row is a wrapping flex row on phones, and drops out of the way
      // from md so its day and times sit in the list's two columns.
      expect(row.tagName).toBe("DIV");
      expect(row.className).toContain("flex flex-wrap");
      expect(row.className).toContain("md:contents");
      expect(row.querySelector("dt + dd")?.className).toContain("ml-auto");
    }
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
      const first = doc.querySelector("#reviews figure");
      const stars = first?.querySelector('[aria-hidden="true"]:has(svg)');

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
      // The second review is never the featured one, so it is a plain card.
      const unrated = doc.querySelectorAll("#reviews figure")[1];

      expect(unrated?.textContent).not.toMatch(/Rated/);
      expect(unrated?.querySelector('svg[data-icon="star"]')).toBeNull();
      expect(unrated?.querySelector('[aria-hidden="true"]')).toBeNull();
      expect(unrated?.firstElementChild?.tagName).toBe("BLOCKQUOTE");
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
        expect(doc.querySelector("video[autoplay]")).toBeNull();
        // Only the hero's background video loops: muted, and hidden until
        // the hero video script plays it.
        expect(
          doc.querySelector(
            "video[loop]:not([data-hero-video][muted][hidden])",
          ),
        ).toBeNull();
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
    // Two items: one column, never more than half the items.
    expect(masonry.querySelector("#gallery ul")?.className).toContain(
      "columns-1",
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
      expect(form?.getAttribute("data-taban-form")).toBe("quote");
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
  it("the embed is a titled frame that loads nothing by itself, never sandboxed, with the new-tab link under it", async () => {
    const doc = await page(siteWith([BOOKING]));
    const frame = doc.querySelector("#booking iframe");
    const link = frame?.nextElementSibling;

    // No src: the frame asks the provider for nothing until the visitor
    // follows the panel's button.
    expect(frame?.hasAttribute("src")).toBe(false);
    expect(frame?.hasAttribute("srcdoc")).toBe(true);
    expect(frame?.getAttribute("title")).toBe(
      "Online booking for Fictional Falls Plumbing Co.",
    );
    expect(frame?.hasAttribute("sandbox")).toBe(false);
    expect(frame?.className).toContain("min-h-embed");
    expect(link?.tagName).toBe("A");
    expect(text(link ?? null)).toBe("Open booking in a new tab");
    expect(link?.getAttribute("href")).toBe(BOOKING_URL);
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link?.className).not.toContain("sr-only");
  });

  it("the embed's panel is one primary button that loads the booking page into the frame itself", async () => {
    const doc = await page(siteWith([BOOKING]));
    const panel = parse(
      doc.querySelector("#booking iframe")?.getAttribute("srcdoc") ?? "",
    );
    const links = [...panel.querySelectorAll("a")];

    expect(links).toHaveLength(1);
    expect(text(links[0] ?? null)).toBe("Show the booking calendar");
    expect(links[0]?.getAttribute("href")).toBe(BOOKING_URL);
    expect(links[0]?.getAttribute("target")).toBe("_self");
    expect(text(panel.querySelector("p"))).toBe(
      "The booking calendar comes from booking.example. It loads here when you ask for it.",
    );
    // Nothing in the panel loads anything: no script, frame, image or link.
    expect(
      panel.querySelector("script, iframe, img, link, video, [src]"),
    ).toBeNull();
    expect(panel.documentElement.getAttribute("lang")).toBe("en");
    // The button is tap-sized and drawn with the theme's button colours.
    const css = panel.querySelector("style")?.textContent ?? "";
    expect(css).toMatch(
      /\.button\{[^}]*min-height:2\.75rem;min-width:2\.75rem/,
    );
    expect(css).toContain("background:var(--button-background)");
    expect(css).toContain("--button-background:");
  });

  it("escapes the booking address in the panel", async () => {
    const site = siteWith([BOOKING]);
    const tricky = 'https://booking.example/a?b=1&c="><script>x</script>';
    site.business.booking_url = tricky;
    const panel = parse(
      (await page(site))
        .querySelector("#booking iframe")
        ?.getAttribute("srcdoc") ?? "",
    );

    expect(panel.querySelector("script")).toBeNull();
    expect(panel.querySelector("a")?.getAttribute("href")).toBe(tricky);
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
    // A trade's booking button: from the label table, by kind.
    expect(text(link ?? null)).toBe("Book a visit");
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
    location: "address",
    team: "[data-team-member]",
    video: "video[controls], a[data-video-link]",
    before_after: "[data-ba-pair] figure[data-ba]",
    price_list: "[data-price]",
    highlights: 'li > svg[data-icon="clock"]',
    services: "li h3",
    about: "img",
    reviews: "figure blockquote",
    gallery: "li video",
    service_area_hours: "dl",
    cta_band: "h2 ~ a",
    quote_form: "form[data-taban-form]",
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
      // Masonry with fewer than five items never reaches three columns.
      [layout, layout === "grid" ? 3 : 5, false] as const,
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

describe("the cover hero", () => {
  const COVER: HeroSection = { ...HERO, layout: "cover" };

  it("puts the text over the picture, under a scrim that covers all of it", async () => {
    const doc = await page(siteWith([COVER]));
    const frame = doc.querySelector("#hero [data-hero-cover]");
    const [picture, scrim, content] = [...(frame?.children ?? [])];

    expect(frame?.className).toContain("relative isolate");
    expect(frame?.className).toContain("min-h-cover");
    // The picture fills the frame; the scrim lies over the whole of it.
    expect(picture?.tagName).toBe("IMG");
    expect(picture?.className).toContain("absolute inset-0 -z-10");
    expect(picture?.className).toContain("object-cover");
    expect(scrim?.className).toBe("absolute inset-0 -z-10 bg-scrim");
    expect(scrim?.getAttribute("aria-hidden")).toBe("true");
    expect(scrim?.children).toHaveLength(0);
    // The text is in the scrim's text colour, left-aligned in the column.
    const column = content?.querySelector(".text-on-scrim");
    expect(content?.className).toContain("max-w-content");
    expect(column?.className).toContain("items-start");
    expect(column?.querySelector("h1")).not.toBeNull();
    expect(text(column ?? null)).toContain(
      "Same-day visits across the fictional valley.",
    );
  });

  it("draws nothing on the picture outside the scrim's colours", async () => {
    const doc = await page(siteWith([COVER]));
    const frame = doc.querySelector("#hero [data-hero-cover]");

    for (const element of frame?.querySelectorAll("*") ?? []) {
      // No theme text colour or primary colour may reach the photograph.
      expect(element.getAttribute("class") ?? "").not.toMatch(
        /text-(text|muted-text|primary)\b|bg-(primary|button-background)|text-button-text/,
      );
    }
    const button = frame?.querySelector("a");
    expect(button?.className).toContain(
      "border-on-scrim bg-on-scrim text-scrim-solid",
    );
    expect(button?.className).toContain("focus-visible:outline-on-scrim");
  });

  it("loads its picture eagerly, with high priority and the full width", async () => {
    const doc = await page(siteWith([COVER, ABOUT]));
    const eager = [...doc.querySelectorAll("img")].filter(
      (image) => image.getAttribute("loading") === "eager",
    );

    expect(eager).toHaveLength(1);
    expect(eager[0]?.closest("section")?.id).toBe("hero");
    expect(eager[0]?.getAttribute("fetchpriority")).toBe("high");
  });

  it("without a picture is drawn as the centred layout, and publishes", async () => {
    const cover = await page(
      siteWith([{ ...COVER, media_id: null }]),
      "publish",
    );
    const centred = await page(
      siteWith([{ ...COVER, layout: "centered", media_id: null }]),
      "publish",
    );

    expect(cover.querySelector("[data-hero-cover], [data-scrim]")).toBeNull();
    expect(cover.getElementById("hero")?.outerHTML).toBe(
      centred.getElementById("hero")?.outerHTML,
    );
    expect(cover.querySelector("#hero a")?.className).toContain(
      "bg-button-background",
    );
  });

  it("with a video, keeps the poster as its eager picture and adds the background video, hidden", async () => {
    const doc = await page(siteWith([{ ...COVER, media_id: "van-tour" }]));
    const poster = doc.querySelector("#hero [data-hero-cover] img");
    const video = doc.querySelector("#hero video");

    expect(poster?.getAttribute("loading")).toBe("eager");
    expect(poster?.getAttribute("fetchpriority")).toBe("high");
    expect(video?.hasAttribute("data-hero-video")).toBe(true);
    expect(video?.getAttribute("preload")).toBe("none");
    for (const attribute of ["muted", "loop", "playsinline", "hidden"]) {
      expect(video?.hasAttribute(attribute), attribute).toBe(true);
    }
    for (const attribute of ["autoplay", "controls", "poster"]) {
      expect(video?.hasAttribute(attribute), attribute).toBe(false);
    }
    expect(video?.getAttribute("aria-hidden")).toBe("true");
    expect(video?.className).toContain("motion-reduce:hidden");
    // The poster is drawn first, the video over it, the scrim over both.
    const frame = [
      ...(doc.querySelector("#hero [data-hero-cover]")?.children ?? []),
    ];
    expect(frame.map((child) => child.tagName).slice(0, 3)).toEqual([
      "IMG",
      "VIDEO",
      "DIV",
    ]);
  });

  it("with a video, has a hidden pause and play button lettered like the scrim button", async () => {
    const doc = await page(siteWith([{ ...COVER, media_id: "van-tour" }]));
    const button = doc.querySelector("#hero button[data-video-toggle]");
    const icons = [...(button?.querySelectorAll("span") ?? [])];

    expect(button?.getAttribute("type")).toBe("button");
    expect(button?.hasAttribute("hidden")).toBe(true);
    expect(button?.getAttribute("aria-label")).toBe(
      "Pause the background video",
    );
    for (const name of [
      "min-h-tap",
      "min-w-tap",
      "bg-on-scrim",
      "text-scrim-solid",
      "border-on-scrim",
      "focus-visible:outline-on-scrim",
    ]) {
      expect(button?.classList.contains(name), name).toBe(true);
    }
    expect(
      icons.map((icon) => icon.querySelector("svg")?.getAttribute("data-icon")),
    ).toEqual(["pause", "play"]);
    expect(icons.map((icon) => icon.hasAttribute("hidden"))).toEqual([
      false,
      true,
    ]);
  });

  it("further down the page shows its video's poster only, and the page has no script", async () => {
    const doc = await page(
      siteWith([
        { ...HERO, media_id: null },
        { ...COVER, id: "cover", media_id: "van-tour" },
      ]),
    );

    expect(doc.querySelector("#cover video")).toBeNull();
    expect(doc.querySelector("#cover button")).toBeNull();
    expect(doc.querySelector("#cover [data-hero-cover] img")).not.toBeNull();
    expect(doc.querySelectorAll("script")).toHaveLength(0);
  });

  it("is on the background tone, and the section after it on the surface", async () => {
    const doc = await page(siteWith([COVER, HIGHLIGHTS, SERVICES]));

    expect(
      ["hero", "highlights", "services"].map((id) =>
        doc.getElementById(id)?.getAttribute("data-tone"),
      ),
    ).toEqual(["background", "surface", "background"]);
  });
});

describe("highlights", () => {
  it("the strip is one compact row of icons and labels, with no detail", async () => {
    const doc = await page(siteWith([{ ...HERO, media_id: null }, HIGHLIGHTS]));
    const section = doc.getElementById("highlights");

    expect(section?.className).toContain("py-5");
    expect(section?.className).not.toContain("py-section");
    expect(section?.querySelector("ul")?.className).toContain(
      "grid grid-cols-2 gap-4 md:flex md:flex-wrap md:justify-center",
    );
    expect(text(section)).not.toContain("Call before 10 AM");
    expect(section?.querySelector("h3")).toBeNull();
  });

  it("the cards show each item's icon, label and detail, in the card grid", async () => {
    const doc = await page(
      siteWith([
        { ...HERO, media_id: null },
        { ...HIGHLIGHTS, layout: "cards" },
      ]),
    );
    const section = doc.getElementById("highlights");
    const cards = [...(section?.querySelectorAll("li") ?? [])];

    expect(section?.className).toContain("py-section");
    expect(section?.querySelector("ul")?.className).toContain("lg:grid-cols-6");
    expect(cards).toHaveLength(3);
    expect(cards[0]?.className).toContain("shadow-card");
    expect(cards[0]?.className).toContain("bg-background");
    expect(text(cards[0]?.querySelector("h3") ?? null)).toBe("Same-day visits");
    expect(text(cards[0]?.querySelector("p") ?? null)).toBe(
      "Call before 10 AM and we come the same day.",
    );
    // An item with no detail is its icon and label alone.
    expect(cards[2]?.querySelector("p")).toBeNull();
  });

  it.each(LAYOUTS.highlights)(
    "without a heading keeps one for screen readers (%s)",
    async (layout) => {
      const doc = await page(
        siteWith([
          { ...HERO, media_id: null },
          { ...HIGHLIGHTS, layout, heading: null },
        ]),
      );
      const heading = doc.getElementById("highlights-heading");

      expect(text(heading)).toBe("Highlights");
      expect(heading?.className).toBe("sr-only");
      expect(heading?.tagName).toBe("H2");
    },
  );

  it("shows a placeholder detail as a badge in the cards, and stops a publish", async () => {
    const section = {
      ...HIGHLIGHTS,
      layout: "cards",
      items: [
        { label: "Same-day visits", detail: placeholder("n") },
        ...HIGHLIGHTS.items.slice(1),
      ],
    } as HighlightsSection;

    const doc = await page(siteWith([section]));

    expect(text(doc.querySelector("#highlights li [data-placeholder]"))).toBe(
      "Needs: n",
    );
    await expect(render(siteWith([section]), "", "publish")).rejects.toThrow(
      new UnpublishablePlaceholderError(
        "pages[0].sections[0].items[0].detail",
        "n",
      ),
    );
  });

  it.each([3, 4, 5, 6])(
    "lays out %i cards with no card alone at the edge",
    async (count) => {
      const items = Array.from({ length: count }, (_, index) => ({
        label: `Reason ${String(index + 1)}`,
      })) as unknown as HighlightsSection["items"];
      const doc = await page(
        siteWith([{ ...HIGHLIGHTS, layout: "cards", items }]),
      );

      expect(doc.querySelectorAll("#highlights li")).toHaveLength(count);
      expect(doc.querySelector("#highlights ul")?.className).toContain(
        count === 4 ? "md:grid-cols-2" : "lg:grid-cols-6",
      );
    },
  );

  it("adds no text of its own: only the labels the site file holds", async () => {
    const doc = await page(siteWith([{ ...HIGHLIGHTS, heading: null }]));
    const section = doc.getElementById("highlights");

    expect(
      [...(section?.querySelectorAll("h1, h2, li") ?? [])].map((element) =>
        text(element),
      ),
    ).toEqual([
      "Highlights",
      "Same-day visits",
      "Prices agreed first",
      "We tidy up after ourselves",
    ]);
    expect(section?.querySelectorAll("p, a, small, strong")).toHaveLength(0);
  });
});

describe("service icons", () => {
  const withIcons = (icons: readonly (string | undefined)[]) =>
    icons.map((icon, index) => ({
      name: `Service ${String(index + 1)}`,
      ...(icon === undefined ? {} : { icon }),
    })) as unknown as ServicesSection["items"];
  const iconsIn = (doc: Document) =>
    [...doc.querySelectorAll("#services li svg")].map((icon) =>
      icon.getAttribute("data-icon"),
    );

  it("the grid shows each card's icon above its name when every item has one", async () => {
    const items = withIcons(["wrench", "droplet", "flame"]);
    const doc = await page(siteWith([{ ...SERVICES, items }]));

    expect(iconsIn(doc)).toEqual(["wrench", "droplet", "flame"]);
    for (const card of doc.querySelectorAll("#services li")) {
      expect(card.firstElementChild?.tagName).toBe("svg");
      expect(card.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
      expect(card.firstElementChild?.getAttribute("class")).toContain(
        "text-primary",
      );
    }
  });

  it("the grid shows no icons when one item has none", async () => {
    const items = withIcons(["wrench", undefined, "flame"]);
    const doc = await page(siteWith([{ ...SERVICES, items }]));

    expect(iconsIn(doc)).toEqual([]);
  });

  it("pictures win: with a picture on every item the grid shows pictures, not icons", async () => {
    const items = withIcons(["wrench", "droplet"]).map((item) => ({
      ...item,
      image_id: "drain-photo",
    })) as unknown as ServicesSection["items"];
    const doc = await page(siteWith([{ ...SERVICES, items }]));

    expect(iconsIn(doc)).toEqual([]);
    expect(doc.querySelectorAll("#services li img")).toHaveLength(2);
  });

  it("pictures win even when only some items have one: neither pictures nor icons show", async () => {
    const [first, second] = withIcons(["wrench", "droplet"]);
    const items = [
      { ...first, image_id: "drain-photo" },
      second,
    ] as unknown as ServicesSection["items"];
    const doc = await page(siteWith([{ ...SERVICES, items }]));

    expect(iconsIn(doc)).toEqual([]);
    expect(doc.querySelector("#services li img")).toBeNull();
  });

  it("the list replaces the tick with each item's icon when every item has one", async () => {
    const items = withIcons(["wrench", "droplet", "flame"]);
    const doc = await page(siteWith([{ ...SERVICES, layout: "list", items }]));

    expect(iconsIn(doc)).toEqual(["wrench", "droplet", "flame"]);
  });

  it("the list keeps the tick when one item has no icon", async () => {
    const items = withIcons(["wrench", undefined]);
    const doc = await page(siteWith([{ ...SERVICES, layout: "list", items }]));

    expect(iconsIn(doc)).toEqual(["check", "check"]);
  });
});

describe("the phone menu", () => {
  it("opens below the whole header row, so the wordmark and button stay on one line", async () => {
    const doc = await page(siteWith([HERO]));
    const header = doc.querySelector("header");
    const menu = header?.querySelector("details");
    const links = menu?.querySelector("nav");

    // The header is the links' positioning parent; the menu itself is not.
    expect(header?.classList.contains("relative")).toBe(true);
    expect(menu?.className).toBe("md:hidden");
    expect(menu?.className).not.toMatch(/basis-full|relative/);
    for (const expected of [
      "absolute",
      "inset-x-0",
      "top-full",
      "bg-background",
    ]) {
      expect(links?.classList.contains(expected), expected).toBe(true);
    }
    expect(menu?.hasAttribute("open")).toBe(false);
  });
});

describe("services tiles", () => {
  const services = (count: number, icons: boolean) =>
    Array.from({ length: count }, (_, index) => ({
      name: `Service ${String(index + 1)}`,
      description:
        index === 0
          ? "A long description that runs over several lines in a narrow tile, and is shown in full: never clamped, cut short or hidden."
          : "Short.",
      ...(icons ? { icon: "scissors" } : {}),
      image_id: "drain-photo",
    })) as unknown as ServicesSection["items"];

  it("are two to a row on phones and three from md, in a row that wraps and centres", async () => {
    const doc = await page(
      siteWith([{ ...SERVICES, layout: "tiles", items: services(5, true) }]),
    );
    const list = doc.querySelector("#services ul");

    // One description is over 60 characters: one tile to a row on phones.
    expect(list?.className).toBe("mt-6 tiles tiles-1 md:tiles-3");
    expect(list?.querySelectorAll(":scope > li.tile")).toHaveLength(5);
  });

  it.each([
    [7, false],
    [8, true],
    [12, true],
  ])(
    "with %i services take a fourth column from lg: %s",
    async (count, four) => {
      const doc = await page(
        siteWith([
          { ...SERVICES, layout: "tiles", items: services(count, true) },
        ]),
      );

      expect(
        doc.querySelector("#services ul")?.className.includes("lg:tiles-4"),
      ).toBe(four);
    },
  );

  it("show every description in full, with nothing that clamps or cuts text", async () => {
    const items = services(3, true);
    const doc = await page(siteWith([{ ...SERVICES, layout: "tiles", items }]));

    expect(text(doc.querySelector("#services li p"))).toBe(
      items[0].description,
    );
    for (const element of doc.querySelectorAll("#services *")) {
      expect(element.getAttribute("class") ?? "").not.toMatch(
        /line-clamp|truncate|text-ellipsis|overflow-hidden|max-h-|h-\d/,
      );
    }
  });

  it("stretch every tile in a row to the tallest: the row is a flex row that stretches", async () => {
    // The tiles utility sets align-items: stretch, and no tile sets its own
    // height or alignment, so tiles in a row are equal in height.
    const doc = await page(
      siteWith([{ ...SERVICES, layout: "tiles", items: services(4, true) }]),
    );
    const css = doc.querySelector("style[data-css]")?.textContent ?? "";

    expect(css).toMatch(/\.tiles\{[^}]*align-items:stretch/);
    for (const tile of doc.querySelectorAll("#services li")) {
      expect(tile.className).not.toMatch(/self-|\bh-|items-stretch/);
    }
  });

  it("show each service's icon when every one has one, and never a picture", async () => {
    const doc = await page(
      siteWith([{ ...SERVICES, layout: "tiles", items: services(3, true) }]),
    );

    expect(
      [...doc.querySelectorAll("#services li svg")].map((icon) =>
        icon.getAttribute("data-icon"),
      ),
    ).toEqual(["scissors", "scissors", "scissors"]);
    expect(doc.querySelector("#services img")).toBeNull();
  });

  it("show a tick on every tile when one service has no icon", async () => {
    const items = services(3, true);
    const withOneMissing = [
      items[0],
      { name: "No icon" },
      ...items.slice(2),
    ] as unknown as ServicesSection["items"];
    const doc = await page(
      siteWith([{ ...SERVICES, layout: "tiles", items: withOneMissing }]),
    );

    expect(
      [...doc.querySelectorAll("#services li svg")].map((icon) =>
        icon.getAttribute("data-icon"),
      ),
    ).toEqual(["check", "check", "check"]);
  });
});

describe("featured reviews", () => {
  const FEATURED: ReviewsSection = {
    ...REVIEWS,
    layout: "featured",
    items: [
      {
        reviewer_name: "First In Order",
        text: "Written first.\nShown first, whatever its rating.",
        rating: 3,
        source: "client_provided",
      },
      {
        reviewer_name: "Higher Rated",
        text: "Rated higher, but second.",
        rating: 5,
        source: "client_provided",
      },
      {
        reviewer_name: "Third",
        text: "Third in order.",
        source: "client_provided",
      },
    ],
  };

  it("features the first review in order, never the highest rated", async () => {
    const doc = await page(siteWith([FEATURED]));
    const featured = doc.querySelector("#reviews figure[data-featured]");

    expect(doc.querySelectorAll("#reviews figure[data-featured]")).toHaveLength(
      1,
    );
    expect(featured?.querySelector("blockquote")?.textContent).toBe(
      "Written first.\nShown first, whatever its rating.",
    );
    expect(featured?.querySelector("strong")?.textContent).toBe(
      "First In Order",
    );
    expect(
      [...doc.querySelectorAll("#reviews ul figure strong")].map(
        (name) => name.textContent,
      ),
    ).toEqual(["Higher Rated", "Third"]);
  });

  it("shows the featured text large and in full, with a quote mark hidden from screen readers", async () => {
    const doc = await page(siteWith([FEATURED]));
    const featured = doc.querySelector("#reviews figure[data-featured]");
    const mark = featured?.firstElementChild;

    expect(featured?.querySelector("blockquote p")?.className).toContain(
      "text-lead",
    );
    expect(mark?.getAttribute("aria-hidden")).toBe("true");
    expect(mark?.textContent).toBe("“");
  });

  it("shows no summary figure: no average, count or total", async () => {
    const doc = await page(siteWith([FEATURED]));
    const main = text(doc.querySelector("main"));

    expect(main).not.toMatch(
      /average|reviews? in total|based on|\d+ reviews?/i,
    );
    // The only figures are each rated review's own "Rated N out of 5".
    expect(main.match(/\d+(\.\d+)?/g)).toEqual(["3", "5", "5", "5"]);
  });

  it("with a single review shows it large, with nothing below it", async () => {
    const doc = await page(
      siteWith([{ ...FEATURED, items: [FEATURED.items[0]] }]),
    );
    const section = doc.getElementById("reviews");

    expect(section?.querySelectorAll("figure")).toHaveLength(1);
    expect(section?.querySelector("figure[data-featured]")).not.toBeNull();
    expect(section?.querySelector("ul")).toBeNull();
  });
});

describe("the split call to action band", () => {
  const SPLIT: CtaBandSection = { ...CTA, layout: "split" };

  it("puts the text on one side and the action on the other from md up", async () => {
    const doc = await page(
      siteWith([
        { ...HERO, media_id: null },
        { ...SPLIT, background_image_id: null },
      ]),
    );
    const band = doc.getElementById("cta");
    const split = band?.querySelector("[data-cta-split]");
    const [words, action] = [...(split?.children ?? [])];

    expect(band?.getAttribute("data-tone")).toBe("band");
    expect(band?.className).toContain("bg-primary text-on-primary");
    expect(split?.className).toContain("flex-col");
    expect(split?.className).toContain(
      "md:flex-row md:items-center md:justify-between",
    );
    expect(words?.querySelector("h2")).not.toBeNull();
    expect(text(words ?? null)).toContain("we'll send a price");
    expect(action?.querySelector("a")?.className).toContain(
      "bg-on-primary text-primary",
    );
  });

  it("with an image puts the split on a solid primary panel", async () => {
    const doc = await page(siteWith([{ ...HERO, media_id: null }, SPLIT]));
    const panel = doc.querySelector('#cta [data-panel="primary"]');

    expect(panel?.querySelector("[data-cta-split]")).not.toBeNull();
    expect(panel?.className).toContain("bg-primary text-on-primary");
  });

  it("is left out of the tone count, like the other bands", async () => {
    const doc = await page(
      siteWith([{ ...HERO, media_id: null }, SPLIT, SERVICES]),
    );

    expect(doc.getElementById("services")?.getAttribute("data-tone")).toBe(
      "surface",
    );
  });
});

describe("the overlapping about", () => {
  const OVERLAP: AboutSection = { ...ABOUT, layout: "overlap" };

  it("puts the text on a solid card in the other tone, never on the picture", async () => {
    const doc = await page(siteWith([{ ...HERO, media_id: null }, OVERLAP]));
    const frame = doc.querySelector("#about [data-about-overlap]");
    const [picture, card] = [...(frame?.children ?? [])];

    expect(doc.getElementById("about")?.getAttribute("data-tone")).toBe(
      "surface",
    );
    expect(picture?.tagName).toBe("IMG");
    expect(card?.getAttribute("data-about-card")).toBe("");
    expect(card?.className).toContain("bg-background");
    expect(card?.className).toContain("shadow-card");
    expect(card?.querySelector("h2")).not.toBeNull();
    expect(card?.querySelectorAll("p")).toHaveLength(2);
    // The picture holds no text.
    expect(picture?.children).toHaveLength(0);
  });

  it("stays inside the content column on phones: inset, and pulled up only by a little", async () => {
    const doc = await page(siteWith([OVERLAP]));
    const card = doc.querySelector("#about [data-about-card]");

    // Side margins inside the column, no negative side margin, no width
    // wider than its parent: it cannot widen the page.
    expect(card?.className).toContain("mx-4");
    expect(card?.className).not.toMatch(/-mx-|-ml-|-mr-|w-screen|translate-x/);
    expect(card?.className).toContain("-mt-6");
  });

  it("without an image is a centred text column", async () => {
    const doc = await page(siteWith([{ ...OVERLAP, image_id: null }]));

    expect(doc.querySelector("#about [data-about-overlap]")).toBeNull();
    expect(doc.querySelector("#about .mx-auto.md\\:w-2\\/3 h1")).not.toBeNull();
  });
});

describe("a fine heading face", () => {
  /** The sizes a heading may have: subheading (22px at 375px in soft) and up. */
  const HEADING_SIZES = ["text-subheading", "text-heading", "text-display"];

  it.each(["soft"] as const)(
    "is set only at heading sizes in the %s theme, never for body, small or label text",
    async (theme) => {
      const full = loadSample("full");
      for (const site of [
        full,
        withOtherLayouts(full),
        withLayoutsShifted(full, 2),
      ]) {
        site.theme = { id: theme };
        for (const { slug } of site.pages) {
          const doc = await page(site, "preview", slug);
          for (const element of doc.querySelectorAll(
            "h1, h2, h3, h4, .font-heading, .small-heading",
          )) {
            if (element.classList.contains("sr-only")) continue;
            expect(
              HEADING_SIZES.some((size) => element.classList.contains(size)),
              element.outerHTML.slice(0, 120),
            ).toBe(true);
          }
          // A review's name is body text: never in the heading face.
          for (const name of doc.querySelectorAll("figcaption strong")) {
            expect(name.className).toBe("");
          }
        }
      }
    },
  );
});

describe("a display face kept to large headings", () => {
  /** The sizes Anton may be drawn at: 32px and up at 375px in editorial. */
  const LARGE = ["text-heading", "text-display"];

  it("keeps the editorial face to headings of 24px or more on a phone, and small ones in the body face, bold", async () => {
    const full = loadSample("full");
    const variables = themeVariables("editorial");

    // At subheading size (22px on a phone) the face is the body face, bold.
    expect(variables["--font-small-heading"]).toBe(
      themes.editorial.typography.body_font,
    );
    expect(variables["--small-heading-weight"]).toBe("700");
    expect(
      themes.editorial.typography.scale.heading.at_phone * 16,
    ).toBeGreaterThanOrEqual(24);
    for (const site of [
      full,
      withOtherLayouts(full),
      withLayoutsShifted(full, 2),
    ]) {
      site.theme = { id: "editorial" };
      for (const { slug } of site.pages) {
        const doc = await page(site, "preview", slug);
        // Everything drawn in Anton: the h1 and h2 headings (unless they
        // take the small-heading face), and anything set in font-heading.
        for (const element of doc.querySelectorAll("h1, h2, .font-heading")) {
          if (element.classList.contains("sr-only")) continue;
          if (element.classList.contains("small-heading")) continue;
          expect(
            LARGE.some((size) => element.classList.contains(size)),
            element.outerHTML.slice(0, 120),
          ).toBe(true);
        }
        // Card titles, names and other small headings never ask for it.
        for (const element of doc.querySelectorAll(
          "h3, h4, .small-heading, .text-subheading, .text-lead, .text-body, .text-small",
        )) {
          expect(
            element.classList.contains("font-heading"),
            element.outerHTML.slice(0, 120),
          ).toBe(false);
        }
      }
    }
  });

  it("leaves the other themes' small headings in their heading face", () => {
    for (const id of ["clean", "warm", "bold", "soft", "rich"] as const) {
      expect(themeVariables(id)["--font-small-heading"]).toBe(
        themes[id].typography.heading_font,
      );
    }
  });
});

describe("before and after", () => {
  const LEAD: Section = { ...HERO, media_id: null };
  const moving = (
    layout: "wipe" | "side_by_side",
    motion?: "none" | "subtle" | "lively",
  ) => {
    const site = siteWith([LEAD, { ...BEFORE_AFTER, layout }]);
    if (motion !== undefined) site.theme = { ...site.theme, motion };
    return site;
  };

  it.each(["subtle", "lively"] as const)(
    "draws the wipe as a shared frame only with motion (%s)",
    async (motion) => {
      const doc = await page(moving("wipe", motion));

      expect(
        doc.querySelector("#results ul")?.classList.contains("ba-wipe"),
      ).toBe(true);
    },
  );

  it.each([undefined, "none"] as const)(
    "draws the wipe exactly as side by side without motion (%s)",
    async (motion) => {
      const wipe = await page(moving("wipe", motion));
      const side = await page(moving("side_by_side", motion));
      const pairs = (doc: Document) =>
        doc.querySelector("#results ul")?.innerHTML ?? "";

      expect(wipe.querySelector(".ba-wipe")).toBeNull();
      expect(pairs(wipe)).toBe(pairs(side));
    },
  );

  it.each(LAYOUTS.before_after)(
    "labels each photo in text on the photo, and keeps both photos and labels in the page (%s)",
    async (layout) => {
      const doc = await page(moving(layout, "lively"));
      const pair = doc.querySelector("#results [data-ba-pair]");
      const figures = [...(pair?.querySelectorAll("figure[data-ba]") ?? [])];

      expect(figures.map((figure) => figure.getAttribute("data-ba"))).toEqual([
        "before",
        "after",
      ]);
      for (const figure of figures) {
        const label = figure.querySelector("figcaption");
        expect(label?.className).toContain("bg-scrim-solid");
        expect(label?.className).toContain("text-on-scrim");
        expect(label?.className).not.toContain("sr-only");
        expect(figure.querySelector("img")?.getAttribute("loading")).toBe(
          "lazy",
        );
      }
      // The caption line is outside both figures, so nothing clips it.
      const caption = pair?.querySelector("[data-ba-caption]");
      expect(caption?.closest("figure")).toBeNull();
      expect(text(caption ?? null)).toBe(
        "Before and after: A blocked drain cleared and jetted.",
      );
    },
  );

  it("uses the pair's alt text in place of the image's own, when set", async () => {
    const doc = await page(moving("side_by_side"));
    const [first, second] = [
      ...doc.querySelectorAll("#results [data-ba-pair]"),
    ];

    expect(
      first?.querySelector("[data-ba=before] img")?.getAttribute("alt"),
    ).toBe("The drain before: blocked with leaves");
    expect(
      first?.querySelector("[data-ba=after] img")?.getAttribute("alt"),
    ).toBe("A white van with a fictional plumbing logo");
    expect(
      second?.querySelector("[data-ba=before] img")?.getAttribute("alt"),
    ).toBe("Two plumbers in matching overalls");
  });

  it("puts every wipe rule inside view-timeline support and no reduced-motion request", async () => {
    const css = await buildCss(classNamesIn('<ul class="ba-wipe"></ul>'));
    const guard =
      "@supports (animation-timeline:view()) and (animation-range:entry 100% contain 70%){@media (prefers-reduced-motion:no-preference){";

    expect(css).toContain(guard);
    const rules = css.slice(css.indexOf(guard));
    expect(rules).toContain(
      ".ba-wipe [data-ba=after]{animation:var(--animate-ba-wipe)",
    );
    expect(css.indexOf(".ba-wipe")).toBeGreaterThan(css.indexOf(guard));
    // From the whole before (the after clipped away) to the whole after.
    expect(css).toMatch(
      /@keyframes ba-wipe\{0%\{clip-path:inset\(0 100% 0 0\)\}to\{clip-path:inset\(0\)\}\}/,
    );
  });

  it.each(LAYOUTS.before_after)(
    "without a heading keeps one for screen readers (%s)",
    async (layout) => {
      const doc = await page(
        siteWith([LEAD, { ...BEFORE_AFTER, layout, heading: null }]),
      );
      const heading = doc.getElementById("results-heading");

      expect(text(heading)).toBe("Before and after");
      expect(heading?.className).toBe("sr-only");
    },
  );

  it("renders nothing when hidden", async () => {
    const doc = await page(siteWith([LEAD, { ...BEFORE_AFTER, hidden: true }]));

    expect(doc.getElementById("results")).toBeNull();
  });
});

describe("tiles on phones", () => {
  const tiles = (description: string) =>
    Array.from({ length: 4 }, (_, index) => ({
      name: `Service ${String(index + 1)}`,
      description,
      icon: "scissors",
    })) as unknown as ServicesSection["items"];

  it.each([
    ["short descriptions", "A short line.", "tiles-2"],
    ["exactly 60 characters", "x".repeat(60), "tiles-2"],
    ["one over 60 characters", "x".repeat(61), "tiles-1"],
  ])("with %s are %s below md", async (_label, description, perRow) => {
    const doc = await page(
      siteWith([{ ...SERVICES, layout: "tiles", items: tiles(description) }]),
    );
    const list = doc.querySelector("#services ul");

    expect(list?.classList.contains(perRow)).toBe(true);
    expect(list?.classList.contains("md:tiles-3")).toBe(true);
  });

  it("left-aligns every tile, in one column or two", async () => {
    for (const description of ["Short.", "x".repeat(80)]) {
      const doc = await page(
        siteWith([{ ...SERVICES, layout: "tiles", items: tiles(description) }]),
      );
      for (const tile of doc.querySelectorAll("#services li")) {
        expect(tile.className).toContain("items-start");
        expect(tile.className).not.toMatch(/text-center|items-center/);
      }
    }
  });
});

describe("service tiles keep words whole on phones", () => {
  // What the rule does to the layout is measured in a real browser:
  // browser/section-layout.browser.test.ts.
  const css = (doc: Document) =>
    doc.querySelector("style[data-css]")?.textContent ?? "";

  it("carry tile-words, which applies below md only", async () => {
    const doc = await page(siteWith([{ ...SERVICES, layout: "tiles" }]));
    const tiles = [...doc.querySelectorAll("#services li")];

    expect(tiles).toHaveLength(SERVICES.items.length);
    for (const tile of tiles) {
      expect(tile.classList.contains("tile")).toBe(true);
      expect(tile.classList.contains("tile-words")).toBe(true);
    }
    expect(css(doc)).toMatch(
      /@media not all and \(min-width:48rem\)\{\.tile-words\.tile\{flex-grow:1;min-width:min-content\}\.tile-words\.tile>:is\(h2,h3,p\)\{max-width:min\([^}]*100vw[^}]*;overflow-wrap:break-word\}\}/,
    );
  });

  it("leave team cards, and the services' other layouts, as they were", async () => {
    for (const section of [
      { ...TEAM, layout: "grid" },
      { ...SERVICES, layout: "grid" },
      { ...SERVICES, layout: "list" },
    ] as const) {
      const doc = await page(siteWith([section]));

      expect(doc.querySelector(".tile-words")).toBeNull();
      expect(css(doc)).not.toContain("tile-words");
    }
  });
});

describe("the hours section, side by side", () => {
  type Serves = SiteFile["business"]["serves"];
  const hours = async (
    layout: ServiceAreaHoursSection["layout"],
    serves: Serves,
    areas: string[],
  ) => {
    const site = siteWith([{ ...AREAS, layout }]);
    site.business.serves = serves;
    site.business.service_areas = areas;
    return (await page(site)).getElementById("area-hours");
  };
  const LISTED = ["Fictional Falls", "North Example"];

  it.each<[string, Serves, string[]]>([
    ["customers only visit", "at_location", []],
    [
      "customers only visit, with areas left in the file",
      "at_location",
      LISTED,
    ],
    ["travels but has listed no areas", "on_site", []],
    ["does both but has listed no areas", "both", []],
  ])("is drawn as stacked for a business that %s", async (_, serves, areas) => {
    const side = await hours("side_by_side", serves, areas);
    const stacked = await hours("stacked", serves, areas);

    expect(side?.querySelectorAll("dt")).toHaveLength(7);
    expect(text(side)).not.toContain("Service areas");
    expect(side?.outerHTML).toBe(stacked?.outerHTML);
    expect(side?.querySelector(".md\\:grid-cols-2")).toBeNull();
    expect(side?.querySelector(".mx-auto.md\\:w-1\\/2")).not.toBeNull();
  });

  it.each<Serves>(["on_site", "both"])(
    "keeps two columns, areas then hours, for %s with areas",
    async (serves) => {
      const side = await hours("side_by_side", serves, LISTED);
      const columns = side?.querySelector(".md\\:grid-cols-2");

      expect(columns?.children).toHaveLength(2);
      expect(text(columns?.children[0] ?? null)).toContain("North Example");
      expect(columns?.children[1]?.querySelectorAll("dt")).toHaveLength(7);
      expect(side?.querySelector(".md\\:w-1\\/2")).toBeNull();
    },
  );
});

describe("team", () => {
  // A hero in front, so the team's heading is an h2 and each name an h3.
  const LEAD: Section = { ...HERO, media_id: null };
  const person = (index: number, photo = true) => ({
    name: `Person ${String.fromCharCode(65 + index)}`,
    role: "Stylist",
    photo_id: photo ? "member-ada" : null,
  });
  const people = (count: number, photo = true) =>
    Array.from({ length: count }, (_, index) =>
      person(index, photo),
    ) as unknown as TeamSection["members"];
  // The second member has no photo.
  const mixed = [
    TEAM.members[0],
    { ...TEAM.members[1], photo_id: null },
    TEAM.members[2],
  ] as unknown as TeamSection["members"];

  it.each(LAYOUTS.team)(
    "adds nothing about anyone: its text is exactly the site file's words (%s)",
    async (layout) => {
      const doc = await page(siteWith([LEAD, { ...TEAM, layout }]));
      const section = doc.getElementById("team");
      // Every field here is plain text: TEAM holds no placeholder.
      const plain = (value: unknown): string =>
        typeof value === "string" ? value : "";
      const words = [
        TEAM.heading,
        TEAM.intro,
        ...TEAM.members.flatMap((member) => [
          member.name,
          member.role,
          member.bio,
        ]),
      ]
        .map(plain)
        .join("");

      expect((section?.textContent ?? "").replaceAll(/\s+/g, "")).toBe(
        words.replaceAll(/\s+/g, ""),
      );
      const members = [
        ...(section?.querySelectorAll("[data-team-member]") ?? []),
      ];
      expect(members.map((member) => text(member.querySelector("h3")))).toEqual(
        TEAM.members.map((member) => member.name),
      );
      expect(
        members.map((member) => text(member.querySelector("h3 + p"))),
      ).toEqual(TEAM.members.map((member) => member.role));
    },
  );

  it("the grid tops every card with a square, cropped, lazy photo with its media's alt", async () => {
    const doc = await page(siteWith([LEAD, TEAM]));
    const photos = [...doc.querySelectorAll("#team [data-team-member] img")];

    expect(photos).toHaveLength(3);
    for (const photo of photos) {
      expect(photo.className).toContain("aspect-square");
      expect(photo.className).toContain("object-cover");
      expect(photo.getAttribute("loading")).toBe("lazy");
    }
    expect(photos[0]?.getAttribute("alt")).toBe("Ada Inventa in work overalls");
    expect(doc.querySelector("#team [data-initials]")).toBeNull();
  });

  it("the list puts a small round photo beside each name", async () => {
    const doc = await page(siteWith([LEAD, { ...TEAM, layout: "list" }]));
    const rows = [...doc.querySelectorAll("#team [data-team-member]")];

    expect(rows).toHaveLength(3);
    for (const row of rows) {
      const photo = row.querySelector("img");
      expect(photo?.className).toContain("rounded-full");
      expect(photo?.className).toContain("aspect-square");
      expect(photo?.nextElementSibling?.querySelector("h3")).not.toBeNull();
    }
  });

  it("with a photo missing, the grid shows initials circles hidden from screen readers, and no photos", async () => {
    const doc = await page(siteWith([LEAD, { ...TEAM, members: mixed }]));
    const circles = [...doc.querySelectorAll("#team [data-initials]")];

    expect(doc.querySelector("#team img")).toBeNull();
    expect(circles.map((circle) => text(circle))).toEqual(["AI", "BM", "CN"]);
    for (const circle of circles) {
      expect(circle.getAttribute("aria-hidden")).toBe("true");
      expect(circle.className).toContain("bg-primary");
      expect(circle.className).toContain("text-on-primary");
    }
  });

  it("with a photo missing, the list shows no picture at all", async () => {
    const doc = await page(
      siteWith([LEAD, { ...TEAM, layout: "list", members: mixed }]),
    );

    expect(doc.querySelector("#team img")).toBeNull();
    expect(doc.querySelector("#team [data-initials]")).toBeNull();
  });

  it.each([
    [1, "tiles-1", ""],
    [2, "tiles-1", ""],
    [3, "tiles-2", "lg:tiles-3"],
    [7, "tiles-2", "lg:tiles-3"],
    [8, "tiles-2", "lg:tiles-4"],
    [24, "tiles-2", "lg:tiles-4"],
  ])(
    "the grid of %i is %s on phones, two from md, and %s from lg, centring a short last row",
    async (count, phones, wide) => {
      const doc = await page(
        siteWith([LEAD, { ...TEAM, members: people(count) }]),
      );
      const list = doc.querySelector("#team ul");

      expect(list?.classList.contains("tiles")).toBe(true);
      expect(list?.classList.contains(phones)).toBe(true);
      expect(list?.classList.contains("md:tiles-2")).toBe(true);
      for (const lg of ["lg:tiles-3", "lg:tiles-4"]) {
        expect(list?.classList.contains(lg)).toBe(lg === wide);
      }
      for (const card of doc.querySelectorAll("#team li")) {
        expect(card.classList.contains("tile")).toBe(true);
      }
    },
  );

  // How wide each word is drawn is measured in a real browser:
  // browser/section-layout.browser.test.ts.
  describe("the grid's count on phones, by its longest words", () => {
    const plain = { name: "Tal Ash", role: "Stylist" };
    const others = [plain, { name: "Bo Rook", role: "Stylist" }];
    const perRow = async (
      member: object,
      { lead = [LEAD], at = 0 }: { lead?: Section[]; at?: number } = {},
    ) => {
      const members = others.toSpliced(at, 0, {
        ...plain,
        ...member,
      }) as unknown as TeamSection["members"];
      const doc = await page(siteWith([...lead, { ...TEAM, members }]));
      const list = doc.querySelector("#team ul");
      // Only the phones' count depends on the words.
      expect(list?.classList.contains("md:tiles-2")).toBe(true);
      expect(list?.classList.contains("lg:tiles-3")).toBe(true);
      const pairs = list?.classList.contains("tiles-2") === true;
      expect(list?.classList.contains("tiles-1")).toBe(!pairs);
      return pairs ? 2 : 1;
    };

    it.each([
      ["a word at the limit", "Sunniva", 2],
      ["a word one over it", "Anderson", 1],
      ["several short words", "Ana de la Cruz Ash", 2],
      ["a long second word", "Ana Brightwater", 1],
      ["short words joined by a hyphen", "Ana Smith-Jones", 2],
      ["short words joined by U+2010", "Ana Smith\u2010Jones", 2],
      ["a long word after a hyphen", "Ana Smith-Brightwater", 1],
      ["a hyphen before a digit", "Anna-22", 1],
      ["a non-breaking hyphen", "Ana\u2011Ines", 1],
      ["a no-break space", "Ana\u00a0Ines", 1],
      ["a narrow no-break space", "Ana\u202fInes", 1],
      ["a zero-width joiner", "Ana\u200dInes", 1],
      ["seven letters and no m or w", "Tininal", 2],
      ["an m, which counts two", "Timinal", 1],
      ["a w, which counts two", "Tiwinal", 1],
      ["a first M, which counts two", "Madelin", 1],
      ["a first W, which counts two", "Wadelin", 1],
      ["a later capital, which counts two", "AnaInes", 1],
      ["a composed accent at the limit", "Ren\u00e9es", 2],
      ["a composed accent one over it", "Ren\u00e9ess", 1],
      ["a decomposed accent at the limit", "Rene\u0301s", 2],
      ["a decomposed accent one over it", "Rene\u0301es", 1],
      ["digits, which count two each", "Ana1234", 1],
      ["an apostrophe, which counts two", "O'Haran", 1],
      ["three Cyrillic letters", "\u042f\u043d\u0430", 2],
      ["four Cyrillic letters", "\u0410\u043d\u043d\u0430", 1],
      ["three CJK characters", "\u7530\u4e2d\u592a", 2],
      ["four CJK characters", "\u7530\u4e2d\u592a\u90ce", 1],
      ["an emoji, two units of two", "Ana\u{1f600}", 2],
      ["an emoji after four letters", "Anna\u{1f600}", 1],
    ])("a name with %s: %s", async (_label, name, expected) => {
      expect(await perRow({ name })).toBe(expected);
    });

    it("counts Wim as longer than Tim", async () => {
      // "Tim" is one, one and two; "Wim" two, one and two. Three more fit
      // after the first, and not after the second.
      expect(await perRow({ name: "Timinn" })).toBe(2);
      expect(await perRow({ name: "Timinna" })).toBe(1);
      expect(await perRow({ name: "Wiminn" })).toBe(1);
      expect(await perRow({ name: "Wimin" })).toBe(2);
    });

    it.each([
      ["a word at the limit", "Receptionist", 2],
      ["a word one over it", "Receptionists", 1],
      ["several words", "Senior stylist and colour lead", 2],
      ["a long second word", "Lead physiotherapist", 1],
    ])("a role with %s: %s", async (_label, role, expected) => {
      expect(await perRow({ role })).toBe(expected);
    });

    it.each([0, 1, 2])(
      "one long name is enough, at position %i",
      async (at) => {
        expect(await perRow({ name: "Bartholomew Ash" }, { at })).toBe(1);
      },
    );

    it.each(["name", "role"])(
      "a %s still to be written fits",
      async (field) => {
        const note = "the longest imaginable appellation";
        expect(await perRow({ [field]: placeholder(note) })).toBe(2);
      },
    );

    it("as the page's first section is one, whatever the names", async () => {
      expect(await perRow({ name: "Ina Ash" }, { lead: [] })).toBe(1);
      expect(
        await perRow(
          { name: "Ina Ash" },
          { lead: [{ ...LEAD, hidden: true }] },
        ),
      ).toBe(1);
    });
  });

  it.each(LAYOUTS.team)(
    "a name and a role may break anywhere, and a bio only between words (%s)",
    async (layout) => {
      const doc = await page(siteWith([LEAD, { ...TEAM, layout }]));
      const breaking = [...doc.querySelectorAll("#team .wrap-anywhere")];

      expect(breaking.map((element) => text(element))).toEqual([
        "Ada InventaOwner and plumber",
        "Bo MadeupApprentice plumber",
        "Cy NotrealOffice manager",
      ]);
      expect(doc.querySelector("style[data-css]")?.textContent).toContain(
        ".wrap-anywhere{overflow-wrap:anywhere}",
      );
    },
  );

  it("the list is one column on phones and two from lg", async () => {
    const doc = await page(
      siteWith([LEAD, { ...TEAM, layout: "list", members: people(5, false) }]),
    );
    const list = doc.querySelector("#team ul");

    expect(list?.className).toContain("lg:grid-cols-2");
    expect(list?.className).not.toMatch(/(^|\s)grid-cols-/);
  });

  it.each(LAYOUTS.team)(
    "without a heading keeps one for screen readers (%s)",
    async (layout) => {
      const doc = await page(
        siteWith([LEAD, { ...TEAM, layout, heading: null }]),
      );
      const heading = doc.getElementById("team-heading");

      expect(text(heading)).toBe("Our team");
      expect(heading?.className).toBe("sr-only");
    },
  );

  it.each(LAYOUTS.team)("renders nothing when hidden (%s)", async (layout) => {
    const doc = await page(siteWith([HERO, { ...TEAM, layout, hidden: true }]));

    expect(doc.getElementById("team")).toBeNull();
  });

  it.each([
    ["Ada Inventa", "AI"],
    ["Sunniva", "S"],
    ["  Imre  van der Example ", "IE"],
    ["émile ørsted", "ÉØ"],
  ])("takes the initials of %s as %s", (name, expected) => {
    expect(initials(name)).toBe(expected);
  });

  it("takes no initials from a placeholder name", () => {
    expect(initials(placeholder("n"))).toBe("");
  });
});

describe("booking with a person", () => {
  const LEAD: Section = { ...HERO, media_id: null };
  const withLinks = (members: TeamSection["members"]) =>
    members.map((member, index) => ({
      ...member,
      booking_url: `https://booking.example/person-${String(index + 1)}`,
    })) as unknown as TeamSection["members"];
  const salon = (
    layout: "grid" | "list",
    members = withLinks(TEAM.members),
  ) => {
    const site = siteWith([LEAD, { ...TEAM, layout, members }]);
    site.business.kind = "beauty";
    return site;
  };

  it.each(
    LAYOUTS.team.flatMap((layout) =>
      THEME_IDS.map((theme) => [layout, theme] as const),
    ),
  )(
    "gives every member a tap-sized, secondary button to their own booking page (%s, %s)",
    async (layout, theme) => {
      const site = salon(layout);
      site.theme = { id: theme };
      const doc = await page(site, "publish");
      const members = [...doc.querySelectorAll("#team [data-team-member]")];

      expect(members).toHaveLength(3);
      members.forEach((member, index) => {
        const buttons = [...member.querySelectorAll("a")];
        expect(buttons).toHaveLength(1);
        const button = buttons[0];
        expect(button?.getAttribute("href")).toBe(
          `https://booking.example/person-${String(index + 1)}`,
        );
        expect(button?.getAttribute("target")).toBe("_blank");
        expect(button?.getAttribute("rel")).toBe("noopener noreferrer");
        expect(button?.className).toContain("min-h-tap");
        expect(button?.className).toContain("min-w-tap");
        expect(button?.className).toContain("border-primary");
        expect(button?.className).not.toContain("bg-button-background");
      });
    },
  );

  it.each(LAYOUTS.team)(
    "reads 'Book with <first name>' for a salon, its accessible name the full name (%s)",
    async (layout) => {
      const doc = await page(salon(layout));
      const buttons = [...doc.querySelectorAll("#team [data-team-member] a")];

      expect(buttons.map((button) => text(button))).toEqual([
        "Book with Ada",
        "Book with Bo",
        "Book with Cy",
      ]);
      expect(
        buttons.map((button) => button.getAttribute("aria-label")),
      ).toEqual([
        "Book with Ada Inventa",
        "Book with Bo Madeup",
        "Book with Cy Notreal",
      ]);
    },
  );

  it.each([
    ["beauty", "Book with Ada", "Book with Ada Inventa"],
    ["wellness", "Book with Ada", "Book with Ada Inventa"],
    ["health", "Book with Ada", "Book with Ada Inventa"],
    ["fitness", "Book with Ada", "Book with Ada Inventa"],
    ["education", "Book with Ada", "Book with Ada Inventa"],
    ["pet_care", "Book with Ada", "Book with Ada Inventa"],
    ["food", "Book a table", "Book a table with Ada Inventa"],
    ["trade", "Book a visit", "Book a visit with Ada Inventa"],
    ["home_services", "Book a visit", "Book a visit with Ada Inventa"],
    ["auto", "Book a service", "Book a service with Ada Inventa"],
    ["retail", "Book online", "Book online with Ada Inventa"],
    ["other", "Book online", "Book online with Ada Inventa"],
  ] as const)(
    "for a %s business reads %j, named %j",
    (kind, label, accessibleName) => {
      expect(personBookingLabel(kind, "Ada  Inventa")).toEqual({
        label,
        accessibleName,
      });
    },
  );

  it("names a one-word name once, and falls back to the business label for a placeholder name", () => {
    expect(personBookingLabel("beauty", "Imre")).toEqual({
      label: "Book with Imre",
      accessibleName: "Book with Imre",
    });
    expect(personBookingLabel("beauty", null)).toEqual({
      label: "Book an appointment",
      accessibleName: "Book an appointment",
    });
  });

  it.each(LAYOUTS.team)(
    "shows no member button when only some members have a booking page (%s)",
    async (layout) => {
      const members = withLinks(TEAM.members);
      const some = [
        members[0],
        { ...members[1], booking_url: null },
        members[2],
      ] as unknown as TeamSection["members"];
      const doc = await page(salon(layout, some));

      expect(doc.querySelector("#team a")).toBeNull();
    },
  );

  it("leaves the section's own booking button where it is", async () => {
    const members = withLinks(TEAM.members);
    const some = [
      members[0],
      { ...members[1], booking_url: null },
      members[2],
    ] as unknown as TeamSection["members"];
    const site = salon("grid", some);
    site.pages[0].sections.push(
      structuredClone({ ...BOOKING, layout: "button" }) as never,
    );
    const doc = await page(site);

    expect(doc.querySelector("#team a")).toBeNull();
    expect(text(doc.querySelector("#booking a"))).toBe("Book an appointment");
  });

  it("with buttons, puts one card to a row on phones, whatever the count", async () => {
    const doc = await page(salon("grid"));
    const list = doc.querySelector("#team ul");

    expect(list?.classList.contains("tiles-1")).toBe(true);
    expect(list?.classList.contains("tiles-2")).toBe(false);
    expect(list?.classList.contains("lg:tiles-3")).toBe(true);
  });

  it("puts a grid card's button at its foot, as wide as the card", async () => {
    const doc = await page(salon("grid"));

    for (const member of doc.querySelectorAll("#team [data-team-member]")) {
      const button = member.querySelector("a");
      expect(button?.parentElement?.className).toContain("mt-auto");
      expect(button?.className).toContain("w-full");
    }
  });
});

describe("the video section", () => {
  const LEAD: Section = { ...HERO, media_id: null };

  it.each(LAYOUTS.video)(
    "plays its file only when asked: controls, no autoplay, loop or mute, nothing loaded (%s)",
    async (layout) => {
      const doc = await page(siteWith([LEAD, { ...VIDEO, layout }]));
      const video = doc.querySelector("#video video");

      expect(video?.getAttribute("preload")).toBe("none");
      for (const attribute of [
        "controls",
        "playsinline",
        "poster",
        "width",
        "height",
      ]) {
        expect(video?.hasAttribute(attribute), attribute).toBe(true);
      }
      for (const attribute of ["autoplay", "loop", "muted", "hidden"]) {
        expect(video?.hasAttribute(attribute), attribute).toBe(false);
      }
      expect(video?.getAttribute("aria-label")).toBe(
        "A short tour of the fully stocked van",
      );
    },
  );

  it("offers the video's captions as a track, off until the viewer turns them on", async () => {
    const doc = await page(siteWith([LEAD, VIDEO]));
    const track = doc.querySelector("#video video track");

    expect(track?.getAttribute("kind")).toBe("captions");
    expect(track?.getAttribute("srclang")).toBe("en");
    expect(track?.getAttribute("label")).toBe("English");
    expect(track?.hasAttribute("src")).toBe(true);
    expect(track?.hasAttribute("default")).toBe(false);
  });

  it("has no track when the video has no captions, and the gallery has one when it does", async () => {
    const site = siteWith([LEAD, VIDEO, GALLERY]);
    expect(
      (await page(site)).querySelector("#gallery video track[kind=captions]"),
    ).not.toBeNull();
    site.media = (site.media ?? []).map((asset) =>
      asset.kind === "video" ? { ...asset, captions: null } : asset,
    );
    expect((await page(site)).querySelector("track")).toBeNull();
  });

  it.each(LAYOUTS.video)(
    "a link is the local poster under a play button, opening the provider in a new tab, with no frame (%s)",
    async (layout) => {
      const doc = await page(siteWith([LEAD, { ...VIDEO_LINK, layout }]));
      const section = doc.getElementById("video-link");
      const link = section?.querySelector("a[data-video-link]");

      expect(section?.querySelector("iframe, video, script")).toBeNull();
      expect(link?.getAttribute("href")).toBe(YOUTUBE);
      expect(link?.getAttribute("target")).toBe("_blank");
      expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
      expect(link?.className).toContain("min-h-tap");
      expect(link?.querySelector("img")?.getAttribute("loading")).toBe("lazy");
      expect(link?.querySelector("img")?.getAttribute("src")).toMatch(/^data:/);
      expect(text(link?.querySelector(".sr-only") ?? null)).toBe(
        "Play the video on YouTube (opens in a new tab)",
      );
      // The only address on the section that leaves the site is the link.
      const external = [...(section?.querySelectorAll("[href], [src]") ?? [])]
        .map(
          (element) =>
            element.getAttribute("href") ?? element.getAttribute("src") ?? "",
        )
        .filter((address) => /^https?:/.test(address));
      expect(external).toEqual([YOUTUBE]);
      expect(text(section ?? null)).toContain("Opens on YouTube");
    },
  );

  it.each([
    [YOUTUBE, "YouTube"],
    ["https://youtu.be/FICTIONAL01", "YouTube"],
    ["https://vimeo.com/100000001", "Vimeo"],
    ["https://www.youtube.com/shorts/FICTIONAL01?si=FiCtIoNal1", "YouTube"],
    ["https://vimeo.com/100000001/abc123def4", "Vimeo"],
    ["https://www.instagram.com/reel/FiCtIoNaL1/", "Instagram"],
    ["https://instagram.com/p/FiCtIoNaL1", "Instagram"],
    [
      "https://www.tiktok.com/@fictional.falls/video/7000000000000000001",
      "TikTok",
    ],
    ["https://vm.tiktok.com/ZMFiCtIoN/", "TikTok"],
  ])("names the provider of %s as %s", (url, name) => {
    expect(providerName(url)).toBe(name);
  });

  it.each([
    ["https://www.instagram.com/reel/FiCtIoNaL1/", "Instagram"],
    [
      "https://www.tiktok.com/@fictional.falls/video/7000000000000000001",
      "TikTok",
    ],
  ])(
    "an %s link says where it opens, and loads nothing from there",
    async (url, provider) => {
      const link = {
        ...VIDEO_LINK,
        source: { kind: "link" as const, url, poster_id: "drain-photo" },
      };
      const doc = await page(siteWith([LEAD, link]));
      const section = doc.getElementById("video-link");

      expect(text(section?.querySelector("a .sr-only") ?? null)).toBe(
        `Play the video on ${provider} (opens in a new tab)`,
      );
      expect(text(section ?? null)).toContain(`Opens on ${provider}`);
      expect(section?.querySelector("iframe, script, video")).toBeNull();
    },
  );

  it("split puts the text beside the video from md, text first on phones", async () => {
    const doc = await page(siteWith([LEAD, { ...VIDEO, layout: "split" }]));
    const grid = doc.querySelector("#video .md\\:grid-cols-2");

    expect(grid).not.toBeNull();
    expect(grid?.firstElementChild?.querySelector("h2")).not.toBeNull();
    expect(grid?.lastElementChild?.tagName).toBe("VIDEO");
  });

  it("wide puts the heading and text in a centred column, the video across the width below", async () => {
    const doc = await page(siteWith([LEAD, VIDEO]));
    const column = doc.querySelector("#video .mx-auto.md\\:w-2\\/3");

    expect(column?.querySelector("h2")).not.toBeNull();
    expect(
      column?.nextElementSibling?.querySelector("video")?.className,
    ).toContain("w-full");
  });

  it.each(LAYOUTS.video)(
    "without a heading keeps one for screen readers (%s)",
    async (layout) => {
      const doc = await page(
        siteWith([LEAD, { ...VIDEO, layout, heading: null }]),
      );
      const heading = doc.getElementById("video-heading");

      expect(text(heading)).toBe("Video");
      expect(heading?.className).toBe("sr-only");
    },
  );

  it("renders nothing when hidden", async () => {
    const doc = await page(siteWith([LEAD, { ...VIDEO, hidden: true }]));

    expect(doc.getElementById("video")).toBeNull();
  });

  it("uses the smallest poster at least as wide as it is drawn, or the largest", () => {
    const image = {
      src: "/m/p-1600.webp",
      width: 1600,
      height: 900,
      alt: "x",
      srcSet:
        "/m/p-480.webp 480w, /m/p-800.webp 800w, /m/p-1200.webp 1200w, /m/p-1600.webp 1600w",
    };

    expect(posterSrc(image, 1200)).toBe("/m/p-1200.webp");
    expect(posterSrc(image, 900)).toBe("/m/p-1200.webp");
    expect(posterSrc(image, 2000)).toBe("/m/p-1600.webp");
    expect(posterSrc({ ...image, srcSet: undefined } as never, 800)).toBe(
      "/m/p-1600.webp",
    );
  });
});

describe("scroll motion", () => {
  const motionSite = (motion?: "none" | "subtle" | "lively") => {
    const site = siteWith([HERO, SERVICES, ABOUT, REVIEWS]);
    if (motion !== undefined) site.theme = { ...site.theme, motion };
    return site;
  };

  it.each([undefined, "none"] as const)(
    "with motion %s, nothing on the page moves and no motion CSS is sent",
    async (motion) => {
      const html = await render(motionSite(motion), "", "preview");
      const doc = parse(html);

      expect(html).not.toMatch(/motion-(subtle|lively|parallax)/);
      expect(html).not.toContain("@keyframes");
      expect(doc.querySelectorAll("[class*='motion-']")).toHaveLength(0);
    },
  );

  it.each(["subtle", "lively"] as const)(
    "with %s, every section but the first eases in, and never the shell",
    async (motion) => {
      const doc = parse(await render(motionSite(motion), "", "preview"));
      const sections = [...doc.querySelectorAll("main > section")];

      expect(sections[0]?.querySelector(`.motion-${motion}`)).toBeNull();
      for (const section of sections.slice(1)) {
        expect(
          section.querySelector(`:scope > .motion-${motion}`),
          section.id,
        ).not.toBeNull();
      }
      expect(
        doc.querySelector(`header .motion-${motion}, footer .motion-${motion}`),
      ).toBeNull();
    },
  );

  it.each(["subtle", "lively"] as const)(
    "with %s, every animation needs view timelines and no reduced-motion request, and moves only opacity and position",
    async (motion) => {
      const html = await render(motionSite(motion), "", "preview");
      const css =
        parse(html).querySelector("style[data-css]")?.textContent ?? "";
      const supports =
        "@supports (animation-timeline:view()) and (animation-range:entry 0% entry min(100%, 5rem))";
      const media = "@media (prefers-reduced-motion:no-preference)";

      // Walk the rules by braces, noting the at-rules each declaration is in.
      const stack: string[] = [];
      let start = 0;
      const animations: string[][] = [];
      for (let index = 0; index < css.length; index += 1) {
        const char = css[index];
        if (char === "{") {
          stack.push(css.slice(start, index).trim());
          start = index + 1;
        } else if (char === "}") {
          const body = css.slice(start, index);
          if (/(^|;)animation(-timeline)?:/.test(body))
            animations.push([...stack]);
          stack.pop();
          start = index + 1;
        } else if (char === ";") {
          const body = css.slice(start, index);
          if (/^animation(-timeline)?:/.test(body.trim()))
            animations.push([...stack]);
          start = index + 1;
        }
      }
      expect(animations.length).toBeGreaterThan(0);
      for (const chain of animations) {
        const enclosing = chain.join(" | ");
        if (enclosing.includes("motion-parallax")) continue;
        expect(chain, enclosing).toContain(supports);
        expect(chain, enclosing).toContain(media);
      }
      // The keyframes change opacity, transforms and clip-path, nothing
      // that moves the layout.
      for (const frames of css.matchAll(/@keyframes [a-z-]+\{(.*?)\}\}/g)) {
        const properties = [...(frames[1] ?? "").matchAll(/([a-z-]+):/g)].map(
          (match) => match[1],
        );
        expect(
          properties.every((name) =>
            ["opacity", "translate", "scale", "rotate", "clip-path"].includes(
              name ?? "",
            ),
          ),
          properties.join(),
        ).toBe(true);
      }
      // A transition (the team fan-out) is only for a mouse, with no
      // reduced-motion request, and only moves the photo.
      for (const rule of css.matchAll(
        /\.motion-[a-z]+ [^{}]*\{transition:([^;}]*)/g,
      )) {
        const before = css.slice(0, rule.index);
        const mouse = before.lastIndexOf(
          "@media (hover:hover) and (pointer:fine)",
        );
        expect(mouse).toBeGreaterThan(
          before.lastIndexOf("@media (prefers-reduced-motion:no-preference)"),
        );
        expect(
          before.lastIndexOf("@media (prefers-reduced-motion:no-preference)"),
        ).toBeGreaterThan(-1);
        expect(rule[1]).toMatch(/^translate [^,]+,rotate [^,]+$/);
      }
    },
  );

  it("lively drifts a first-section cover hero's picture, under the same conditions", async () => {
    const site = siteWith([{ ...HERO, layout: "cover" }, SERVICES]);
    site.theme = { ...site.theme, motion: "lively" };
    const html = await render(site, "", "preview");
    const css = parse(html).querySelector("style[data-css]")?.textContent ?? "";

    expect(
      parse(html)
        .querySelector("#hero img")
        ?.classList.contains("motion-parallax"),
    ).toBe(true);
    expect(css).toMatch(
      /@supports \(animation-timeline:scroll\(\)\)\{@media \(prefers-reduced-motion:no-preference\)\{\.motion-parallax\{/,
    );
  });

  it("subtle never drifts the hero picture", async () => {
    const site = siteWith([{ ...HERO, layout: "cover" }, SERVICES]);
    site.theme = { ...site.theme, motion: "subtle" };

    expect(await render(site, "", "preview")).not.toContain("motion-parallax");
  });

  it("the CSS build knows the motion classes", async () => {
    const css = await buildCss(
      classNamesIn(
        '<div class="motion-subtle motion-lively motion-parallax"></div>',
      ),
    );

    expect(css).toContain(".motion-subtle");
    expect(css).toContain("@keyframes reveal-rise");
  });

  it("never fades text: blocks and cards only rise, and only pictures and videos fade", async () => {
    const css = await buildCss(
      classNamesIn('<div class="motion-subtle motion-lively"></div>'),
    );
    const rise =
      /@keyframes reveal-rise\{([^}]*\{[^}]*\})*\}/.exec(css)?.[0] ?? "";
    const fade =
      /@keyframes reveal-fade\{([^}]*\{[^}]*\})*\}/.exec(css)?.[0] ?? "";

    expect(rise).toContain("translate");
    expect(rise).not.toContain("opacity");
    expect(fade).toContain("opacity");
    // Every rule that fades or masks names pictures and videos only, and
    // never a before-and-after photo.
    for (const rule of css.matchAll(
      /([^{}]*)\{animation:var\(--animate-reveal-(?:fade|mask)\)/g,
    )) {
      expect(rule[1]).toMatch(/:is\(img,\s?video\):not\(\[data-ba\] \*\)$/);
    }
    // Subtle fades pictures; lively opens them from a mask instead.
    expect(css).toMatch(
      /\.motion-subtle :is\(img,video\):not\(\[data-ba\] \*\)\{animation:var\(--animate-reveal-fade\)/,
    );
    expect(css).toMatch(
      /\.motion-lively :is\(img,video\):not\(\[data-ba\] \*\)\{animation:var\(--animate-reveal-mask\)/,
    );
    expect(css).not.toMatch(
      /\.motion-lively [^{]*\{animation:var\(--animate-reveal-fade\)/,
    );
  });

  it("puts carousel depth only on the reviews row below md, with subtle and lively", async () => {
    const css = await buildCss(
      classNamesIn('<div class="motion-subtle motion-lively"></div>'),
    );
    for (const motion of ["subtle", "lively"]) {
      expect(css).toContain(
        `@media not all and (min-width:48rem){.motion-${motion} [data-carousel]>*{animation:var(--animate-carousel-depth);animation-timeline:view(inline)}}`,
      );
    }
    const depth =
      /@keyframes carousel-depth\{([^}]*\{[^}]*\})*\}/.exec(css)?.[0] ?? "";
    expect(depth).toContain("scale:.94");
    expect(depth).not.toContain("opacity");
  });

  it("fans team photos out only for lively, and only for a mouse", async () => {
    const subtle = await buildCss(
      classNamesIn('<div class="motion-subtle"></div>'),
    );
    const lively = await buildCss(
      classNamesIn('<div class="motion-lively"></div>'),
    );

    expect(subtle).not.toContain("data-team-grid");
    expect(lively).toContain(
      "@media (hover:hover) and (pointer:fine){.motion-lively [data-team-grid]>* img{transition:translate .2s,rotate .2s}",
    );
  });

  it("marks the reviews carousel's row, and no other list, for carousel depth", async () => {
    const doc = await page(siteWith([{ ...HERO, media_id: null }, REVIEWS]));

    expect(doc.querySelectorAll("[data-carousel]")).toHaveLength(1);
    expect(doc.querySelector("#reviews [data-carousel]")?.tagName).toBe("UL");
  });
});

describe("masonry columns", () => {
  it.each([
    [1, "columns-1"],
    [2, "columns-1"],
    [3, "columns-2"],
    [4, "columns-2"],
    [5, "columns-2 md:columns-3"],
    [7, "columns-2 md:columns-3"],
    [8, "columns-2 md:columns-3 lg:columns-4"],
    [12, "columns-2 md:columns-3 lg:columns-4"],
  ])("%i items use %s", (count, classes) => {
    expect(masonryColumns(count)).toBe(classes);
  });

  it("never more columns than half the items, rounded up, and never more than the grid's counts", () => {
    for (let count = 1; count <= 40; count += 1) {
      const counts = masonryColumns(count)
        .split(" ")
        .map((name) => Number(name.split("columns-")[1]));
      const most = Math.ceil(count / 2);
      expect(Math.max(...counts)).toBeLessThanOrEqual(most);
      expect(counts[0]).toBeLessThanOrEqual(2);
      expect(Math.max(...counts)).toBeLessThanOrEqual(count >= 8 ? 4 : 3);
    }
  });

  it("four items in masonry are two columns at every width", async () => {
    const doc = await page(
      siteWith([
        {
          ...GALLERY,
          layout: "masonry",
          media_ids: ["van-photo", "drain-photo", "team-photo", "member-ada"],
        },
      ]),
    );
    const list = doc.querySelector("#gallery ul");

    expect(list?.className).toContain("columns-2");
    expect(list?.className).not.toMatch(/md:columns|lg:columns/);
  });
});

describe("action labels", () => {
  it.each([
    ["quote", "trade", "Get a quote"],
    ["quote", "food", "Get a quote"],
    ["quote", "beauty", "Get a quote"],
    ["booking", "food", "Book a table"],
    ["booking", "beauty", "Book an appointment"],
    ["booking", "wellness", "Book an appointment"],
    ["booking", "health", "Book an appointment"],
    ["booking", "pet_care", "Book an appointment"],
    ["booking", "fitness", "Book a class"],
    ["booking", "education", "Book a lesson"],
    ["booking", "trade", "Book a visit"],
    ["booking", "home_services", "Book a visit"],
    ["booking", "auto", "Book a service"],
    ["booking", "retail", "Book online"],
    ["booking", "other", "Book online"],
    ["order", "food", "Order online"],
    ["order", "retail", "Shop online"],
    ["order", "other", "Order online"],
  ] as const)("%s for a %s business reads %s", (action, kind, label) => {
    expect(actionLabel(action, kind)).toBe(label);
  });

  it("a quote never implies a service: it is 'Get a quote' for every kind", () => {
    const kinds = [
      "trade",
      "home_services",
      "beauty",
      "wellness",
      "food",
      "fitness",
      "health",
      "auto",
      "retail",
      "education",
      "pet_care",
      "other",
    ] as const;

    expect(new Set(kinds.map((kind) => actionLabel("quote", kind)))).toEqual(
      new Set(["Get a quote"]),
    );
  });

  it("a restaurant's header, action bar and booking section all read 'Book a table'", async () => {
    const site = siteWith([
      { ...HERO, media_id: null },
      { ...BOOKING, layout: "button" },
    ]);
    site.business.kind = "food";
    site.primary_action = "booking";
    const doc = await page(site);

    expect(text(doc.querySelector("[data-header-action] a"))).toBe(
      "Book a table",
    );
    expect(text(doc.querySelector("[data-action-bar] a"))).toBe("Book a table");
    expect(text(doc.querySelector("#booking a"))).toBe("Book a table");
  });

  it("an order action links to the order page, and its placeholder stops a publish", async () => {
    const site = siteWith([{ ...HERO, media_id: null }]);
    site.primary_action = "order";
    site.business.order_url = "https://order.example/fictional-falls";
    const doc = await page(site);

    expect(
      doc.querySelector("[data-header-action] a")?.getAttribute("href"),
    ).toBe("https://order.example/fictional-falls");
    expect(text(doc.querySelector("[data-action-bar] a"))).toBe("Order online");

    site.business.order_url = placeholder("n");
    const preview = await page(site);
    expect(
      text(preview.querySelector("[data-action-bar] [data-placeholder]")),
    ).toBe("Needs: n");
    await expect(render(site, "", "publish")).rejects.toThrow(
      new UnpublishablePlaceholderError("business.order_url", "n"),
    );
  });
});

describe("the footer, by where the business serves", () => {
  const footerOf = async (serves: "at_location" | "on_site" | "both") => {
    const site = siteWith([{ ...HERO, media_id: null }]);
    site.business.serves = serves;
    return (await page(site)).querySelector("footer");
  };

  it("at_location: the address and a directions link, no service areas", async () => {
    const footer = await footerOf("at_location");

    expect(text(footer?.querySelector("address") ?? null)).toContain(
      "1 Example Lane",
    );
    expect(text(footer)).toContain("Get directions");
    expect(text(footer)).not.toContain("Service areas");
    expect(text(footer)).not.toContain("North Example");
  });

  it("on_site: the service areas, and the address nowhere on the page", async () => {
    const site = siteWith([
      { ...HERO, media_id: null },
      { ...AREAS, layout: "stacked" },
    ]);
    site.business.serves = "on_site";
    const doc = await page(site);

    // The file holds an address, but a business that only goes to its
    // customers never shows it: no address, no directions, anywhere.
    expect(site.business.address).not.toBeNull();
    expect(doc.querySelector("address")).toBeNull();
    expect(text(doc.body)).not.toContain("1 Example Lane");
    expect(text(doc.body)).not.toContain("Get directions");
    expect(text(doc.querySelector("footer"))).toContain("North Example");
  });

  it("both: the address with directions, and the service areas", async () => {
    const footer = await footerOf("both");

    expect(footer?.querySelector("address")).not.toBeNull();
    expect(text(footer)).toContain("Get directions");
    expect(text(footer)).toContain("North Example");
  });

  it("builds the directions link from the address, or uses maps_url", async () => {
    const site = siteWith([{ ...HERO, media_id: null }]);
    const built = (await page(site)).querySelector("footer [data-directions]");

    expect(built?.getAttribute("href")).toBe(
      MAPS_SEARCH +
        encodeURIComponent(
          "1 Example Lane, Fictional Falls, Example State 00000",
        ),
    );
    expect(built?.getAttribute("target")).toBe("_blank");
    expect(built?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(built?.className).toContain("min-h-tap min-w-tap");

    site.business.maps_url = "https://maps.example/fictional-falls";
    const own = (await page(site)).querySelector("footer [data-directions]");
    expect(own?.getAttribute("href")).toBe(
      "https://maps.example/fictional-falls",
    );
  });
});

describe("the location section", () => {
  it("split puts the details beside the storefront photo, with a button-sized directions link", async () => {
    const doc = await page(siteWith([{ ...HERO, media_id: null }, LOCATION]));
    const section = doc.getElementById("find-us");
    const directions = [...(section?.querySelectorAll("a") ?? [])].find(
      (link) => text(link).includes("Get directions"),
    );

    expect(section?.querySelector(".md\\:grid-cols-2 > img")).not.toBeNull();
    expect(directions?.className).toContain("min-h-tap min-w-tap");
    expect(directions?.className).toContain("w-full");
    expect(directions?.getAttribute("target")).toBe("_blank");
  });

  it("split without a photo is a centred column of details", async () => {
    const doc = await page(siteWith([{ ...LOCATION, image_id: null }]));

    expect(doc.querySelector("#find-us img")).toBeNull();
    expect(
      doc.querySelector("#find-us .mx-auto.md\\:w-2\\/3 address"),
    ).not.toBeNull();
  });

  it("card is one centred card in the other tone, with no photo even when one is set", async () => {
    const doc = await page(
      siteWith([
        { ...HERO, media_id: null },
        { ...LOCATION, layout: "card" },
      ]),
    );
    const card = doc.querySelector("#find-us [data-location-card]");

    expect(doc.querySelector("#find-us img")).toBeNull();
    expect(card?.className).toContain("bg-background");
    expect(card?.querySelector("address")).not.toBeNull();
    expect(card?.querySelector("dl")).not.toBeNull();
  });

  it("card stacks the hours under the address at every width, never in two narrow columns", async () => {
    const doc = await page(
      siteWith([
        { ...HERO, media_id: null },
        { ...LOCATION, layout: "card" },
      ]),
    );
    const card = doc.querySelector("#find-us [data-location-card]");
    const address = card?.querySelector("address");
    const hours = card?.querySelector("dl");

    for (const element of card?.querySelectorAll("*") ?? []) {
      expect(element.getAttribute("class") ?? "").not.toMatch(
        /grid-cols-2|col-span/,
      );
    }
    expect(
      (address?.compareDocumentPosition(hours as Node) ?? 0) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it.each(LAYOUTS.location)(
    "keeps each opening period on one line, and a split day on two (%s)",
    async (layout) => {
      const site = siteWith([
        { ...HERO, media_id: null },
        { ...LOCATION, layout },
      ]);
      site.business.hours = {
        periods: [
          { day: "mon", opens: "11:30", closes: "14:30" },
          { day: "mon", opens: "17:00", closes: "22:00" },
        ],
      };
      const doc = await page(site);
      const monday = doc.querySelector("#find-us dd");
      const periods = [...(monday?.querySelectorAll("[data-period]") ?? [])];

      expect(periods.map((period) => text(period))).toEqual([
        "11:30 AM – 2:30 PM",
        "5:00 PM – 10:00 PM",
      ]);
      for (const period of doc.querySelectorAll("[data-period]")) {
        expect(period.className).toContain("block");
        expect(period.className).toContain("whitespace-nowrap");
      }
    },
  );

  it("without a heading keeps 'Find us' for screen readers", async () => {
    const doc = await page(siteWith([{ ...LOCATION, heading: null }]));
    const heading = doc.getElementById("find-us-heading");

    expect(text(heading)).toBe("Find us");
    expect(heading?.className).toBe("sr-only");
  });
});

describe("the price list", () => {
  it("links to each group from a row of tap-sized links, when there is more than one", async () => {
    const doc = await page(siteWith([{ ...HERO, media_id: null }, PRICES]));
    const links = [...doc.querySelectorAll("#prices [data-group-links] a")];

    expect(links.map((link) => text(link))).toEqual(["Call-outs", "Fitting"]);
    for (const link of links) {
      expect(link.className).toContain("min-h-tap min-w-tap");
      const target = link.getAttribute("href")?.slice(1) ?? "";
      expect(doc.getElementById(target)?.textContent).toContain(text(link));
    }
    // A wrapping row of links, never a scrolling one.
    expect(
      doc.querySelector("#prices [data-group-links]")?.className,
    ).toContain("flex-wrap");
  });

  it("shows no group links with a single group", async () => {
    const doc = await page(
      siteWith([{ ...PRICES, groups: [PRICES.groups[0]] }]),
    );

    expect(doc.querySelector("#prices [data-group-links]")).toBeNull();
  });

  it("keeps each price on its line: the name may wrap, the price never shrinks or wraps", async () => {
    const long = {
      ...PRICES,
      groups: [
        {
          name: "Starters",
          items: [
            {
              name: "Slow-roasted heritage carrots with brown butter, hazelnut crumb and whipped goat's curd",
              price: "Market price",
            },
          ],
        },
      ],
    } as PriceListSection;
    const doc = await page(siteWith([long]));
    const row = doc.querySelector("#prices [data-price-item] > div");
    const [name, leader, price] = [...(row?.children ?? [])];

    expect(row?.className).toBe("flex items-baseline gap-2");
    expect(name?.className).toBe("min-w-0");
    expect(leader?.getAttribute("aria-hidden")).toBe("true");
    expect(leader?.className).toContain("flex-1 border-b-2 border-dotted");
    expect(price?.className).toBe("shrink-0 whitespace-nowrap");
    for (const element of doc.querySelectorAll("#prices *")) {
      expect(element.getAttribute("class") ?? "").not.toMatch(
        /line-clamp|truncate|text-ellipsis|overflow-hidden|max-h-/,
      );
    }
  });

  it("columns puts items in two columns from lg; cards puts each group on a card", async () => {
    const columns = await page(siteWith([PRICES]));
    const cards = await page(
      siteWith([
        { ...HERO, media_id: null },
        { ...PRICES, layout: "cards" },
      ]),
    );

    expect(columns.querySelector("#prices ul.lg\\:grid-cols-2")).not.toBeNull();
    const groupCards = [
      ...cards.querySelectorAll("#prices > div > ul > li[id]"),
    ];
    expect(groupCards).toHaveLength(2);
    expect(groupCards[0]?.className).toContain("shadow-card");
    expect(groupCards[0]?.className).toContain("bg-background");
  });

  it("without a heading keeps 'Prices' for screen readers", async () => {
    const doc = await page(siteWith([{ ...PRICES, heading: null }]));

    expect(text(doc.getElementById("prices-heading"))).toBe("Prices");
  });
});
