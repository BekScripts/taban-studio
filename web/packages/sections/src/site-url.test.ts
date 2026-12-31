// @vitest-environment jsdom
/**
 * What `siteUrl` adds to a page's head, that it adds nothing else, and that
 * without it every page is what it was.
 */
import type { SiteFile } from "@taban/site-types";
import { describe, expect, it } from "vitest";

import type { RenderContext, RenderMode } from "./context.tsx";
import { renderPage, standInMedia } from "./index.ts";
import { withOtherLayouts } from "./layouts.ts";
import { backgroundVideo } from "./media.ts";
import { shareImageUrl, siteOrigin } from "./site-url.ts";
import {
  THEME_IDS,
  fixtureSlugs,
  inTheme,
  loadFixture,
  loadSample,
  scriptProblems,
} from "./testing.tsx";

const BASE = "https://fictional-falls.example";

/** The full sample with its placeholders filled in, so it can publish. */
function filledSample(): SiteFile {
  return JSON.parse(
    JSON.stringify(loadSample("full")).replaceAll(
      /\{"placeholder":true,"note":"[^"]*"\}/g,
      '"Filled in for the test"',
    ),
  ) as SiteFile;
}

/** Resolves an image to a path on the site, as the builder does. */
function onSite(
  site: SiteFile,
): Pick<RenderContext, "resolveMedia" | "resolveVideo"> {
  const media = standInMedia(site);
  return {
    ...media,
    resolveMedia: (id) => ({
      ...media.resolveMedia(id),
      src: `/media/${id}.webp`,
    }),
  };
}

function publish(
  site: SiteFile,
  slug: string,
  extra: Partial<RenderContext> = {},
): Promise<string> {
  return renderPage(site, slug, {
    mode: "publish",
    ...onSite(site),
    year: 2026,
    ...extra,
  });
}

/** Only the head: jsdom never frees a parsed page whose elements have ids. */
function headOf(html: string): HTMLHeadElement {
  return new DOMParser().parseFromString(
    `${html.slice(0, html.indexOf("</head>"))}</head></html>`,
    "text/html",
  ).head;
}

function contents(head: HTMLHeadElement, property: string): (string | null)[] {
  return [...head.querySelectorAll(`meta[property="${property}"]`)].map((tag) =>
    tag.getAttribute("content"),
  );
}

/** The head's SEO elements, in the order the page holds them. */
function order(head: HTMLHeadElement): string[] {
  return [
    ...head.querySelectorAll(
      'title, meta[name], meta[property], link[rel="canonical"], link[rel="icon"], script',
    ),
  ]
    .map(
      (element) =>
        element.getAttribute("property") ??
        element.getAttribute("name") ??
        element.getAttribute("rel") ??
        element.localName,
    )
    .filter((name) => name !== "viewport");
}

function pagesOf(
  name: string,
  site: SiteFile,
): (readonly [string, SiteFile, string])[] {
  return THEME_IDS.flatMap((id) => {
    const themed = inTheme(site, id);
    return themed.pages.map(
      (page) =>
        [
          `${name} /${page.slug || "home"} in ${id}`,
          themed,
          page.slug,
        ] as const,
    );
  });
}

const FIXTURE_PAGES = fixtureSlugs().flatMap((slug) =>
  pagesOf(`fixture ${slug}`, loadFixture(slug)),
);
const SAMPLE_PAGES = [
  ...pagesOf("minimal", loadSample("minimal")),
  ...pagesOf("full", loadSample("full")),
  ...pagesOf("full (other layouts)", withOtherLayouts(loadSample("full"))),
];

/** Every address form that is not exactly an https origin. */
const REFUSED = [
  "",
  "/",
  "fictional.example",
  "//fictional.example",
  "http://fictional.example",
  "ftp://fictional.example",
  "https:fictional.example",
  "https://",
  "https://fictional.example/shop",
  "https://fictional.example/shop/",
  "https://fictional.example//",
  "https://fictional.example/.",
  "https://fictional.example?a=1",
  "https://fictional.example?",
  "https://fictional.example/?",
  "https://fictional.example#top",
  "https://fictional.example/#",
  "https://owner:hunter2@fictional.example",
  "https://owner@fictional.example",
  "https://@fictional.example",
  "https://fictional.example:443",
  "HTTPS://fictional.example",
  "https://Fictional.example",
  "https://bücher.example",
  " https://fictional.example",
  "https://fictional.example ",
  "https://fictional\n.example",
  "https://fictional.example\\",
  "blob:https://fictional.example/a",
];

describe("the site's address", () => {
  it.each([
    ["https://fictional.example", "https://fictional.example"],
    ["https://fictional.example/", "https://fictional.example"],
    ["https://www.fictional.example", "https://www.fictional.example"],
    ["https://fictional.example:8443/", "https://fictional.example:8443"],
    ["https://xn--bcher-kva.example", "https://xn--bcher-kva.example"],
  ])("accepts %s", (siteUrl, origin) => {
    expect(siteOrigin(siteUrl)).toBe(origin);
  });

  it.each(REFUSED)(
    "refuses %j, naming the rule and never the address",
    async (siteUrl) => {
      const site = loadSample("minimal");

      const error = await publish(site, "", { siteUrl }).then(
        () => null,
        (caught: unknown) => caught as Error,
      );

      expect(error?.message).toBe(
        "siteUrl must be exactly an https:// address and its host, such as https://example.com: no path, query, fragment, user name or password.",
      );
      expect(error?.cause).toBeUndefined();
    },
  );

  it("is refused in every kind of preview, before the page is even looked up", async () => {
    const site = loadSample("minimal");
    const preview = {
      mode: "preview",
      ...onSite(site),
      siteUrl: BASE,
    } as const;
    const refusal =
      "siteUrl is for publish renders only: a preview never carries the site's address.";

    await expect(renderPage(site, "nowhere", preview)).rejects.toThrow(refusal);
    await expect(
      renderPage(site, "", { ...preview, previewLink: true }),
    ).rejects.toThrow(refusal);
    await expect(
      renderPage(site, "", {
        ...preview,
        frame: { pageHref: (slug) => `/sites/s1?page=${slug}` },
      }),
    ).rejects.toThrow(refusal);
  });
});

describe("without the site's address, a page is what it was", () => {
  const kinds: readonly (readonly [string, Partial<RenderContext>])[] = [
    ["preview", {}],
    ["preview link", { previewLink: true }],
    [
      "preview frame",
      { frame: { pageHref: (slug) => `/sites/s1?page=${slug}&width=375` } },
    ],
  ];
  const cases = [
    ...[...FIXTURE_PAGES, ...SAMPLE_PAGES].flatMap(([name, site, slug]) =>
      kinds.map(
        ([kind, extra]) =>
          [`${name}, ${kind}`, site, slug, "preview", extra] as const,
      ),
    ),
    ...FIXTURE_PAGES.map(
      ([name, site, slug]) =>
        [`${name}, publish`, site, slug, "publish", {}] as const,
    ),
  ] satisfies (readonly [
    string,
    SiteFile,
    string,
    RenderMode,
    Partial<RenderContext>,
  ])[];

  it.each(cases)(
    "%s: left out and undefined give the same bytes, with no address",
    async (_name, site, slug, mode, extra) => {
      const context = { mode, ...standInMedia(site), year: 2026, ...extra };

      const left = await renderPage(site, slug, context);
      // TypeScript refuses an explicit undefined here, but a caller outside
      // its checks could still pass one.
      const unset = await renderPage(site, slug, {
        ...context,
        siteUrl: undefined,
      } as unknown as RenderContext);

      expect(unset).toBe(left);
      expect(left).not.toMatch(/rel="canonical"|og:url|og:image/);
      expect(left).not.toContain("application/ld+json");
    },
  );
});

describe("with the site's address", () => {
  it.each(FIXTURE_PAGES)(
    "%s: one canonical link and one og:url in their places, the data's url, and nothing else",
    async (_name, site, slug) => {
      const page = site.pages.find((candidate) => candidate.slug === slug);
      const address = slug === "" ? `${BASE}/` : `${BASE}/${slug}/`;
      const canonical = `<link rel="canonical" href="${address}"/>`;
      const ogUrl = `<meta property="og:url" content="${address}"/>`;
      const dataUrl = `"url":"${BASE}/",`;

      const without = await publish(site, slug, { structuredData: true });
      const html = await publish(site, slug, {
        structuredData: true,
        siteUrl: BASE,
      });
      const head = headOf(html);

      expect(page?.seo.image_id ?? null).toBeNull();
      expect(contents(head, "og:url")).toEqual([address]);
      expect(contents(head, "og:image")).toEqual([]);
      const links = head.querySelectorAll('link[rel="canonical"]');
      expect([...links].map((link) => link.getAttribute("href"))).toEqual([
        address,
      ]);
      expect(order(head)).toEqual([
        "title",
        "description",
        "canonical",
        "og:title",
        "og:description",
        "og:type",
        "og:site_name",
        "og:url",
        "twitter:card",
        "script",
      ]);
      for (const added of [canonical, ogUrl, dataUrl]) {
        expect(html.split(added), added).toHaveLength(2);
      }
      expect(
        html.replace(canonical, "").replace(ogUrl, "").replace(dataUrl, ""),
      ).toBe(without);
    },
  );

  it("takes one closing slash off, and writes no data block unless asked", async () => {
    const site = loadSample("minimal");

    const html = await publish(site, "", { siteUrl: `${BASE}/` });

    expect(html).toBe(await publish(site, "", { siteUrl: BASE }));
    expect(html).toContain(`<link rel="canonical" href="${BASE}/"/>`);
    expect(html).not.toContain("application/ld+json");
  });

  it("allows only the hero video script and the one data block", async () => {
    for (const slug of fixtureSlugs()) {
      const site = loadFixture(slug);
      for (const page of site.pages) {
        const html = await publish(site, page.slug, {
          structuredData: true,
          siteUrl: BASE,
        });
        const heroVideo = backgroundVideo(site, page) !== null;
        const doc = new DOMParser().parseFromString(html, "text/html");

        expect(
          scriptProblems(doc, { heroVideo, structuredData: true }),
          `${slug} /${page.slug}`,
        ).toEqual([]);
        expect(html.match(/<script/gi)).toHaveLength(heroVideo ? 2 : 1);
      }
    }
  });

  it("adds no element id to the shell, which has only main", async () => {
    const site = loadFixture(fixtureSlugs()[0] ?? "");
    const page = site.pages[0];
    const html = await publish(site, page.slug, {
      structuredData: true,
      siteUrl: BASE,
    });
    const doc = new DOMParser().parseFromString(html, "text/html");
    const sections = page.sections.flatMap(
      (section) => doc.getElementById(section.id) ?? [],
    );

    expect(
      [...doc.querySelectorAll("[id]")]
        .filter(
          (element) => !sections.some((section) => section.contains(element)),
        )
        .map((element) => element.id),
    ).toEqual(["main"]);
  });

  it("keeps the address of a business that only travels out of the head", async () => {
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
      for (const page of site.pages) {
        const html = await publish(site, page.slug, {
          structuredData: true,
          siteUrl: BASE,
        });
        expect(headOf(html).outerHTML).not.toMatch(
          /Hidden Yard|Homeville|99999|PostalAddress/,
        );
      }
    }
  });
});

describe("the link-preview image", () => {
  it.each(
    fixtureSlugs().flatMap((slug) =>
      loadFixture(slug).pages.map((page) => [slug, page.slug] as const),
    ),
  )(
    "fixture %s, page /%s: the one its own seo names, on the site, and only on that page",
    async (slug, pageSlug) => {
      const site = loadFixture(slug);
      const image = site.media?.find((asset) => asset.kind === "image");
      const page = site.pages.find((candidate) => candidate.slug === pageSlug);
      if (image === undefined || page === undefined) {
        throw new Error("Every fixture has an image and this page.");
      }
      const without = await publish(site, pageSlug, { siteUrl: BASE });

      page.seo.image_id = image.id;
      const html = await publish(site, pageSlug, { siteUrl: BASE });
      const tag = `<meta property="og:image" content="${BASE}/media/${image.id}.webp"/>`;

      expect(html).toContain(
        `<meta property="og:url" content="${BASE}${pageSlug === "" ? "/" : `/${pageSlug}/`}"/>${tag}<meta name="twitter:card" content="summary"/>`,
      );
      expect(html.replace(tag, "")).toBe(without);
      for (const other of site.pages.filter((one) => one !== page)) {
        expect(
          contents(
            headOf(await publish(site, other.slug, { siteUrl: BASE })),
            "og:image",
          ),
        ).toEqual([]);
      }
    },
  );

  it("is written for the full sample's home page, which names one, and not for its other page", async () => {
    const site = filledSample();

    const home = headOf(await publish(site, "", { siteUrl: BASE }));
    const contact = headOf(await publish(site, "contact", { siteUrl: BASE }));

    expect(contents(home, "og:image")).toEqual([
      `${BASE}/media/van-photo.webp`,
    ]);
    expect(contents(contact, "og:image")).toEqual([]);
  });

  it("is never asked for without the site's address", async () => {
    const site = loadSample("minimal");
    site.pages[0].seo.image_id = "nowhere";

    await expect(publish(site, "")).resolves.not.toContain("og:image");
  });

  it.each([
    "data:image/png;base64,AAAA",
    "about:blank",
    "blob:https://fictional-falls.example/1",
    "//cdn.example/van.webp",
    "https://cdn.example/van.webp",
    "https://owner@fictional-falls.example/van.webp",
    "http://fictional-falls.example/van.webp",
    "https://fictional-falls.example.evil.example/van.webp",
    "https://[",
  ])("is refused at %s, naming the media and not the address", (src) => {
    expect(() => shareImageUrl(BASE, src, "van-photo")).toThrow(
      new Error(
        'The link-preview image "van-photo" is not on the site\'s own address: a published page only names an image the site holds.',
      ),
    );
  });

  it("stops the render when it is not on the site", async () => {
    const site = filledSample();

    await expect(
      publish(site, "", { ...standInMedia(site), siteUrl: BASE }),
    ).rejects.toThrow('The link-preview image "van-photo" is not on the site');
  });
});

describe("a hostile address", () => {
  it("stays inside its attributes and the data block, and reads back exactly", async () => {
    // Every one of these is a host `URL` accepts.
    const siteUrl = `https://a&amp;"'$&$1.example`;
    const site = loadSample("minimal");
    site.media = [
      {
        kind: "image",
        id: "van",
        storage_key: "van.jpg",
        alt: "Van",
        width: 10,
        height: 10,
      },
    ];
    site.pages[0].seo.image_id = "van";

    const html = await publish(site, "", {
      ...onSite(site),
      resolveMedia: () => ({
        src: `/media/a"><script>alert(1)</script>&$&.webp`,
        width: 10,
        height: 10,
        alt: "",
      }),
      structuredData: true,
      siteUrl,
    });
    const doc = new DOMParser().parseFromString(html, "text/html");
    const data = JSON.parse(
      doc.head.querySelector("script")?.textContent ?? "null",
    ) as { url: string };

    expect(html.match(/<script/gi)).toHaveLength(1);
    expect(
      scriptProblems(doc, { heroVideo: false, structuredData: true }),
    ).toEqual([]);
    expect(
      doc.head.querySelector('link[rel="canonical"]')?.getAttribute("href"),
    ).toBe(`${siteUrl}/`);
    expect(contents(doc.head, "og:url")).toEqual([`${siteUrl}/`]);
    expect(contents(doc.head, "og:image")).toEqual([
      `${siteUrl}/media/a%22%3E%3Cscript%3Ealert(1)%3C/script%3E&$&.webp`,
    ]);
    expect(data.url).toBe(`${siteUrl}/`);
  });
});
