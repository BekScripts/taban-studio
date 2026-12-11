import { describe, expect, it } from "vitest";

import {
  Button,
  Heading,
  Image,
  Section,
  Text,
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
    const html = renderBlock(
      <Section section={{ id: "about" }} surface={true}>
        x
      </Section>,
    );

    expect(html).toContain(
      '<section id="about" aria-labelledby="about-heading"',
    );
    expect(html).toContain("bg-surface");
    expect(html).toContain("max-w-content");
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
      '<p class="text-body">&lt;script&gt;alert(1)&lt;/script&gt;</p>',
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
});

describe("Image", () => {
  it("resolves the media id and keeps its size and alt text", () => {
    const html = renderBlock(<Image mediaId="van-photo" />, {
      position: LATER,
    });

    expect(html).toMatch(/src="data:image\/svg\+xml,/);
    expect(html).toMatch(/width="\d+" height="\d+"/);
    expect(html).toMatch(/alt="[^"]+"/);
  });

  it("loads lazily below the first screen", () => {
    const html = renderBlock(<Image mediaId="van-photo" />, {
      position: LATER,
    });

    expect(html).toContain('loading="lazy"');
  });

  it("loads eagerly, with high priority, in the first visible section", () => {
    const html = renderBlock(<Image mediaId="van-photo" />, {
      position: FIRST,
    });

    expect(html).toContain('loading="eager"');
    expect(html).toContain('fetchPriority="high"');
  });
});

describe("VisuallyHidden", () => {
  it("hides its text from sight only", () => {
    expect(renderBlock(<VisuallyHidden>Menu</VisuallyHidden>)).toBe(
      '<span class="sr-only">Menu</span>',
    );
  });
});
