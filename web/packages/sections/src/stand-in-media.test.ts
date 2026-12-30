// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { renderPage, standInMedia } from "./index.ts";
import { fixtureSlugs, loadFixture, loadSample } from "./testing.tsx";

/** The SVG inside a `data:image/svg+xml,` address. */
function svgOf(src: string): Document {
  const prefix = "data:image/svg+xml,";
  expect(src.startsWith(prefix)).toBe(true);
  return new DOMParser().parseFromString(
    decodeURIComponent(src.slice(prefix.length)),
    "image/svg+xml",
  );
}

describe("standInMedia", () => {
  const site = loadSample("full");
  const media = site.media ?? [];
  const { resolveMedia, resolveVideo } = standInMedia(site);
  const posters = new Set(
    media.flatMap((asset) =>
      asset.kind === "video" && asset.poster_id != null
        ? [asset.poster_id]
        : [],
    ),
  );

  it.each(media.filter((asset) => asset.kind === "image"))(
    "draws image $id at its stored size, labelled, with its alt",
    (asset) => {
      const image = resolveMedia(asset.id);
      const svg = svgOf(image.src);
      const what = posters.has(asset.id) ? "Video" : "Photo";

      expect([image.width, image.height, image.alt]).toEqual([
        asset.width,
        asset.height,
        asset.alt,
      ]);
      expect(svg.documentElement.getAttribute("viewBox")).toBe(
        `0 0 ${String(asset.width)} ${String(asset.height)}`,
      );
      expect(svg.querySelector("text")?.textContent).toBe(
        `${what} to come · ${String(asset.width)} × ${String(asset.height)}`,
      );
      // Nothing from the site file goes into the picture.
      expect(image.src).not.toContain(encodeURIComponent(asset.alt));
      expect(image.src).not.toContain(asset.id);
    },
  );

  it.each(media.filter((asset) => asset.kind === "video"))(
    "gives video $id an empty source and a stand-in poster",
    (asset) => {
      const video = resolveVideo(asset.id);

      expect(video.src).toBe("data:video/mp4,");
      expect([video.width, video.height]).toEqual([asset.width, asset.height]);
      expect(
        svgOf(video.poster ?? "").querySelector("text")?.textContent,
      ).toMatch(/^Video to come/);
    },
  );

  it("refuses an id that is not in the site's media, or of the wrong kind", () => {
    const video = media.find((asset) => asset.kind === "video");
    const image = media.find((asset) => asset.kind === "image");

    expect(() => resolveMedia("nope")).toThrow(/No image/);
    expect(() => resolveMedia(video?.id ?? "")).toThrow(/No image/);
    expect(() => resolveVideo(image?.id ?? "")).toThrow(/No video/);
  });

  it.each(fixtureSlugs())(
    "makes every page of %s ask for nothing but data: addresses",
    async (slug) => {
      const fixture = loadFixture(slug);
      const sources: string[] = [];
      for (const page of fixture.pages) {
        const html = await renderPage(fixture, page.slug, {
          mode: "preview",
          ...standInMedia(fixture),
        });
        const doc = new DOMParser().parseFromString(html, "text/html");
        for (const element of doc.querySelectorAll(
          "img, video, source, track",
        )) {
          for (const name of ["src", "poster", "srcset"]) {
            const value = element.getAttribute(name);
            if (value !== null) sources.push(value);
          }
        }
      }

      expect(sources.length).toBeGreaterThan(0);
      for (const source of sources) expect(source).toMatch(/^data:/);
    },
  );
});
