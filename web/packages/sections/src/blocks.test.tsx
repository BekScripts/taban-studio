import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";

import {
  Backdrop,
  Button,
  cardGrid,
  Heading,
  Icon,
  Image,
  OpeningHoursList,
  Section,
  ServiceAreaList,
  Text,
  useCardClasses,
  VisuallyHidden,
} from "./blocks/index.ts";
import { UnpublishablePlaceholderError } from "./placeholders.ts";
import { loadSample, renderBlock } from "./testing.tsx";

const FIRST = { id: "hero", first: true };
const LATER = { id: "about", first: false };
const placeholder = {
  placeholder: true,
  note: "Owner to confirm years in business",
} as const;

describe("Section", () => {
  it("is labelled by its heading and sits in the content width", () => {
    const html = renderBlock(<Section section={{ id: "about" }}>x</Section>);

    expect(html).toContain(
      '<section id="about" aria-labelledby="about-heading"',
    );
    expect(html).toContain("max-w-content");
    expect(html).toContain("py-section");
  });

  it.each(["background", "surface"] as const)(
    "is drawn on the %s tone its position gives it",
    (tone) => {
      const html = renderBlock(<Section section={{ id: "about" }}>x</Section>, {
        position: { id: "about", first: false, tone },
      });

      expect(html).toContain(`data-tone="${tone}"`);
      expect(html).toContain(`class="bg-${tone} py-section"`);
    },
  );

  it("is on the background when it has no position", () => {
    expect(
      renderBlock(<Section section={{ id: "about" }}>x</Section>),
    ).toContain('data-tone="background"');
  });

  it("sets on_primary text on a primary band, whatever its position", () => {
    const html = renderBlock(
      <Section section={{ id: "cta" }} band="primary">
        x
      </Section>,
      { position: { id: "cta", first: false, tone: "surface" } },
    );

    expect(html).toContain('data-tone="band"');
    expect(html).toContain('class="bg-primary text-on-primary py-section"');
  });

  it("leaves a plain band on the page, with no fill of its own", () => {
    const html = renderBlock(
      <Section section={{ id: "cta" }} band="plain">
        x
      </Section>,
    );

    expect(html).toContain('data-tone="band"');
    expect(html).toContain('class="py-section"');
  });

  it("leaves spacing and width to its child when it bleeds", () => {
    const html = renderBlock(
      <Section section={{ id: "cta" }} band="plain" bleed={true}>
        x
      </Section>,
    );

    expect(html).toBe(
      '<section id="cta" aria-labelledby="cta-heading" data-tone="band">x</section>',
    );
  });
});

describe("Heading", () => {
  it("is the page's h1 in the first visible section", () => {
    const html = renderBlock(<Heading text="Hello" />, { position: FIRST });

    expect(html).toBe('<h1 id="hero-heading" class="text-display">Hello</h1>');
  });

  it("is an h2 in any later section", () => {
    const html = renderBlock(<Heading text="Hello" />, { position: LATER });

    expect(html).toBe('<h2 id="about-heading" class="text-heading">Hello</h2>');
  });

  it("goes one level below its section's heading when sub", () => {
    expect(
      renderBlock(<Heading text="A" sub={true} />, { position: FIRST }),
    ).toMatch(/^<h2 /);
    expect(
      renderBlock(<Heading text="A" sub={true} />, { position: LATER }),
    ).toMatch(/^<h3 /);
  });

  it("can be visible to screen readers only", () => {
    const html = renderBlock(<Heading text="Gallery" visuallyHidden={true} />, {
      position: LATER,
    });

    expect(html).toBe('<h2 id="about-heading" class="sr-only">Gallery</h2>');
  });
});

describe("Text", () => {
  it("escapes site file text", () => {
    const html = renderBlock(<Text value="<script>alert(1)</script>" />);

    expect(html).toBe(
      '<p class="max-w-text text-body">&lt;script&gt;alert(1)&lt;/script&gt;</p>',
    );
  });

  it("shows a placeholder as a marked badge in preview", () => {
    const html = renderBlock(<Text value={placeholder} />);

    expect(html).toContain("data-placeholder");
    expect(html).toContain(
      "<strong>Needs:</strong> Owner to confirm years in business",
    );
  });

  it("refuses a placeholder in publish, naming its location", () => {
    const site = loadSample("full");
    const area = site.business.service_areas?.[2];

    expect(() =>
      renderBlock(<Text value={area ?? ""} />, { site, mode: "publish" }),
    ).toThrow(
      new UnpublishablePlaceholderError(
        "business.service_areas[2]",
        "Owner to confirm the third service area",
      ),
    );
  });
});

describe("Button", () => {
  it("is a link drawn with the theme's button properties", () => {
    const html = renderBlock(<Button href="/contact/">Get a quote</Button>);

    expect(html).toMatch(/^<a href="\/contact\/" class="[^"]*min-h-tap/);
    expect(html).toMatch(/^<a href="\/contact\/" class="[^"]*min-w-tap/);
    expect(html).toContain("bg-button-background text-button-text");
  });

  it("draws the secondary variant as a primary-colour outline", () => {
    const html = renderBlock(
      <Button href="#" variant="secondary">
        More
      </Button>,
    );

    expect(html).toContain("border-primary bg-transparent text-primary");
  });

  it("inverts on a primary background, focus outline included", () => {
    const html = renderBlock(
      <Button href="#" variant="inverse">
        Call
      </Button>,
    );

    expect(html).toContain(
      "bg-on-primary text-primary focus-visible:outline-on-primary",
    );
  });
});

describe("Image", () => {
  it("has no srcset or sizes when the resolver gives one file", () => {
    const html = renderBlock(<Image mediaId="van-photo" sizes="50vw" />);

    expect(html).not.toContain("srcset");
    expect(html).not.toContain("sizes");
  });

  it("resolves the media id and keeps its size and alt text", () => {
    const html = renderBlock(<Image mediaId="van-photo" />, {
      position: LATER,
    });

    expect(html).toMatch(/src="data:image\/svg\+xml,/);
    expect(html).toMatch(/width="\d+" height="\d+"/);
    expect(html).toMatch(/alt="[^"]+"/);
  });

  it("loads lazily, even in the first visible section", () => {
    const html = renderBlock(<Image mediaId="van-photo" />, {
      position: FIRST,
    });

    expect(html).toContain('loading="lazy"');
    expect(html).not.toContain("fetchPriority");
  });

  it("loads eagerly, with high priority, as the priority image", () => {
    const html = renderBlock(<Image mediaId="van-photo" priority={true} />, {
      position: FIRST,
    });

    expect(html).toContain('loading="eager"');
    expect(html).toContain('fetchPriority="high"');
  });

  it("fills its frame, behind its content, when it covers", () => {
    const html = renderBlock(<Image mediaId="van-photo" fit="cover" />);

    expect(html).toContain(
      'class="absolute inset-0 -z-10 h-full w-full object-cover"',
    );
  });
});

describe("Backdrop", () => {
  it("puts the image behind a solid panel that holds the content", () => {
    const html = renderBlock(
      <Backdrop mediaId="van-photo" panel="surface">
        <p>Hello</p>
      </Backdrop>,
    );

    expect(html).toMatch(
      /^<div class="relative isolate overflow-hidden"><img [^>]*object-cover"\/><div data-panel="surface" class="bg-surface text-text"><p>Hello<\/p><\/div><\/div>$/,
    );
  });

  it("can show the image below the content on phones, the panel from md up", () => {
    const html = renderBlock(
      <Backdrop mediaId="van-photo" panel="background" belowOnPhones={true}>
        <p>Hello</p>
      </Backdrop>,
    );

    expect(html).toContain(
      '<div data-panel="background" class="md:bg-background md:text-text"><p>Hello</p></div><img ',
    );
    expect(html).toContain("md:absolute md:inset-0 md:-z-10");
  });
});

describe("OpeningHoursList", () => {
  it("lists every weekday, one line per period, then the note", () => {
    const html = renderBlock(
      <OpeningHoursList hours={loadSample("full").business.hours} />,
    );

    expect(html).toContain(
      '<dt>Monday</dt><dd class="ml-auto text-right md:ml-0 md:text-left"><span data-period="" class="block whitespace-nowrap">8:00 AM – 12:00 PM</span><span data-period="" class="block whitespace-nowrap">1:00 PM – 5:00 PM</span></dd>',
    );
    expect(html).toContain(
      '<dt>Sunday</dt><dd class="ml-auto text-right md:ml-0 md:text-left"><span data-period="" class="block whitespace-nowrap">Closed</span></dd>',
    );
    expect(html.match(/<dt>/g)).toHaveLength(7);
    expect(html).toContain("Owner to confirm whether emergency call-outs");
  });

  it("throws in publish when the hours are a placeholder", () => {
    expect(() =>
      renderBlock(<OpeningHoursList hours={placeholder} />, {
        mode: "publish",
      }),
    ).toThrow(UnpublishablePlaceholderError);
  });
});

describe("ServiceAreaList", () => {
  it("lists the areas in order, with a badge for a placeholder", () => {
    const html = renderBlock(
      <ServiceAreaList areas={["North Example", placeholder]} />,
    );

    expect(html).toMatch(
      /^<ul [^>]*><li [^>]*><svg aria-hidden="true"[^>]*data-icon="map-pin"[^>]*>.*?<\/svg><span [^>]*>North Example<\/span>/,
    );
    expect(html).toContain("Needs:");
  });
});

describe("VisuallyHidden", () => {
  it("hides its text from sight only", () => {
    expect(renderBlock(<VisuallyHidden>Menu</VisuallyHidden>)).toBe(
      '<span class="sr-only">Menu</span>',
    );
  });
});

describe("Icon", () => {
  it("is an inline SVG, hidden from screen readers, in the text's colour and size", () => {
    const html = renderBlock(<Icon name="phone" />);

    expect(html).toMatch(/^<svg aria-hidden="true" focusable="false"/);
    expect(html).toContain('width="1em" height="1em"');
    expect(html).toContain('stroke="currentColor"');
    expect(html).toContain('fill="none"');
    expect(html).toContain("<path ");
    expect(html).not.toMatch(/<title|<use|href=/);
  });

  it("can be filled, for a rating star", () => {
    expect(renderBlock(<Icon name="star" filled={true} />)).toContain(
      'fill="currentColor"',
    );
  });

  it("takes extra classes", () => {
    expect(
      renderBlock(<Icon name="clock" className="text-primary" />),
    ).toContain('class="inline-block shrink-0 text-primary"');
  });
});

describe("cards", () => {
  function Card(): ReactNode {
    return <div className={useCardClasses()}>x</div>;
  }

  it.each([
    ["background", "bg-surface"],
    ["surface", "bg-background"],
  ] as const)(
    "in a section on the %s are filled with the other tone (%s)",
    (tone, fill) => {
      const html = renderBlock(<Card />, {
        position: { id: "services", first: false, tone },
      });

      expect(html).toBe(
        `<div class="rounded-large border border-border shadow-card ${fill}">x</div>`,
      );
    },
  );
});

describe("cardGrid", () => {
  /**
   * How many cards sit on each row at a breakpoint, and the track each row
   * starts on, as the classes lay them out. Every card spans two tracks.
   */
  function rows(
    count: number,
    at: "md" | "lg",
    twoColumns: readonly number[] = [],
  ): { readonly cards: number; readonly start: number }[] {
    const grid = cardGrid(count, twoColumns);
    const tracks = Number(
      new RegExp(`${at}:grid-cols-(\\d)`).exec(grid.list)?.[1] ??
        /md:grid-cols-(\d)/.exec(grid.list)?.[1] ??
        1,
    );
    const span = tracks === 2 ? 1 : 2;
    const laid: { cards: number; start: number }[] = [];
    let track = tracks;
    for (let index = 0; index < count; index += 1) {
      const classes = grid.item(index).split(" ");
      // The widest breakpoint that applies wins, as in the built CSS.
      const prefixes = at === "lg" ? ["lg", "md"] : ["md"];
      let start: number | null = null;
      for (const prefix of prefixes) {
        const found = classes.find((name) =>
          name.startsWith(`${prefix}:col-start-`),
        );
        if (found !== undefined) {
          const value = found.split("-").at(-1) ?? "auto";
          start = value === "auto" ? null : Number(value) - 1;
          break;
        }
      }
      if (start !== null || track + span > tracks) {
        track = start ?? 0;
        laid.push({ cards: 0, start: track });
      }
      const row = laid.at(-1);
      if (row !== undefined) row.cards += 1;
      track += span;
    }
    return laid;
  }

  /** Whether a row is centred: as much room before it as after it. */
  function centred(
    row: { readonly cards: number; readonly start: number } | undefined,
    tracks: number,
  ): boolean {
    return row !== undefined && row.start * 2 + row.cards * 2 === tracks;
  }

  it.each([
    [1, 1, "grid gap-5 md:mx-auto md:w-1/2"],
    [2, 2, "grid gap-5 md:grid-cols-2"],
    [3, 3, "grid gap-5 md:grid-cols-4 lg:grid-cols-6"],
    [4, 3, "grid gap-5 md:grid-cols-4 lg:grid-cols-6"],
    [5, 3, "grid gap-5 md:grid-cols-4 lg:grid-cols-6"],
    [6, 3, "grid gap-5 md:grid-cols-4 lg:grid-cols-6"],
    [7, 3, "grid gap-5 md:grid-cols-4 lg:grid-cols-6"],
    [9, 3, "grid gap-5 md:grid-cols-4 lg:grid-cols-6"],
  ])("gives %i cards %i columns on wide screens", (count, columns, list) => {
    const grid = cardGrid(count);

    expect(grid.columns).toBe(columns);
    expect(grid.list).toBe(list);
  });

  it("keeps a count at two columns when asked: two rows of two", () => {
    const grid = cardGrid(4, [4]);

    expect(grid.columns).toBe(2);
    expect(grid.list).toBe("grid gap-5 md:grid-cols-2");
    expect([0, 1, 2, 3].map((index) => grid.item(index))).toEqual([
      "",
      "",
      "",
      "",
    ]);
  });

  it("spans every card two tracks, with no start, when the rows are full", () => {
    const grid = cardGrid(6);

    expect([0, 1, 2, 3, 4, 5].map((index) => grid.item(index))).toEqual(
      Array.from({ length: 6 }, () => "md:col-span-2"),
    );
  });

  it("centres a last row of one, in rows of three", () => {
    const grid = cardGrid(7);

    expect(grid.item(5)).toBe("md:col-span-2");
    expect(grid.item(6)).toBe("md:col-span-2 md:col-start-2 lg:col-start-3");
    expect(rows(7, "lg").map((row) => row.cards)).toEqual([3, 3, 1]);
    expect(centred(rows(7, "lg").at(-1), 6)).toBe(true);
  });

  it("centres a last row of two, in rows of three", () => {
    const grid = cardGrid(5);

    expect(grid.item(3)).toBe("md:col-span-2 lg:col-start-2");
    expect(rows(5, "lg").map((row) => row.cards)).toEqual([3, 2]);
    expect(centred(rows(5, "lg").at(-1), 6)).toBe(true);
  });

  it("centres a single last card between md and lg, then lets go of it", () => {
    // Three cards: two and one centred from md; one full row of three from lg.
    const grid = cardGrid(3);

    expect(grid.item(2)).toBe("md:col-span-2 md:col-start-2 lg:col-start-auto");
    expect(rows(3, "md")).toEqual([
      { cards: 2, start: 0 },
      { cards: 1, start: 1 },
    ]);
    expect(rows(3, "lg")).toEqual([{ cards: 3, start: 0 }]);
  });

  it("centres a single last card in a grid kept at two columns", () => {
    const grid = cardGrid(5, [5]);

    expect(grid.list).toBe("grid gap-5 md:grid-cols-4");
    expect(grid.item(4)).toBe("md:col-span-2 md:col-start-2");
    expect(rows(5, "md", [5]).at(-1)).toEqual({ cards: 1, start: 1 });
    expect(rows(5, "lg", [5]).at(-1)).toEqual({ cards: 1, start: 1 });
  });

  it.each([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13])(
    "never leaves %i cards with a short last row at the edge, from md or from lg",
    (count) => {
      const medium = rows(count, "md");
      const large = rows(count, "lg");

      // Rows of two from md: a lone last card is centred.
      expect(medium.slice(0, -1).every((row) => row.cards === 2)).toBe(true);
      if (count % 2 === 1) expect(centred(medium.at(-1), 4)).toBe(true);
      // Rows of three from lg (two cards stay a row of two).
      if (count > 2) {
        expect(large.slice(0, -1).every((row) => row.cards === 3)).toBe(true);
        expect(large.at(-1)?.cards).toBe(count % 3 === 0 ? 3 : count % 3);
        expect(centred(large.at(-1), 6) || large.at(-1)?.cards === 3).toBe(
          true,
        );
      }
      // Every row but a centred last one starts at the edge.
      for (const laid of [medium, large]) {
        expect(laid.slice(0, -1).every((row) => row.start === 0)).toBe(true);
      }
    },
  );
});
