/**
 * What a component may know while a page renders: the render context the
 * caller passed, the site and page, and where in the page it sits.
 */
import { createContext, useContext } from "react";
import type { Page, Placeholder, SiteFile } from "@taban/site-types";

import type { FontResolver } from "./fonts.ts";
import type { Tone } from "./tones.ts";

/** `preview` marks placeholders with a badge; `publish` refuses them. */
export type RenderMode = "preview" | "publish";

/** An image ready for an `<img>`: what `resolveMedia` returns. */
export interface ResolvedImage {
  readonly src: string;
  /** Intrinsic width in pixels. */
  readonly width: number;
  /** Intrinsic height in pixels. */
  readonly height: number;
  readonly alt: string;
  /**
   * The same image at several widths, as a `srcset` value with width
   * descriptors ("/media/van-480.webp 480w, …"). `src`, `width` and `height`
   * then describe the largest of them. Left out when there is one file only.
   */
  readonly srcSet?: string;
}

/**
 * Turns an image asset's id from the site file into an image. Components never build
 * image URLs themselves; the static builder (task 1.4) supplies the real one.
 */
export type MediaResolver = (id: string) => ResolvedImage;

/** A video ready for a `<video>`: what `resolveVideo` returns. */
export interface ResolvedVideo {
  readonly src: string;
  /** Intrinsic width in pixels. */
  readonly width: number;
  /** Intrinsic height in pixels. */
  readonly height: number;
  /** The captions file, when the video has one: a `<track>` for every player. */
  readonly captions?: ResolvedCaptions;
  /**
   * A poster for a video the site file gives none: the team app's preview
   * marks a video still to come with one. The builder never sets it.
   */
  readonly poster?: string;
}

/** A video's WebVTT captions, ready for a `<track kind="captions">`. */
export interface ResolvedCaptions {
  readonly src: string;
  /** A language tag for `srclang`, such as `en`. */
  readonly language: string;
  /** The name the player's captions menu shows. */
  readonly label: string;
}

/**
 * Turns a video asset's id from the site file into a playable source. Like
 * images, components never build the URL; the static builder supplies it.
 * The poster and the description come from the site file.
 */
export type VideoResolver = (id: string) => ResolvedVideo;

/** How to render: passed to `renderPage` by its caller. */
export interface RenderContext {
  readonly mode: RenderMode;
  readonly resolveMedia: MediaResolver;
  readonly resolveVideo: VideoResolver;
  /** The footer's copyright year. Defaults to the current year. */
  readonly year?: number;
  /**
   * Where the caller put the theme's font files (`themeFontFiles`). When
   * given, every page loads the theme's web fonts from those addresses and
   * preloads them. Without it, pages use the device's own fonts.
   */
  readonly resolveFont?: FontResolver;
  /**
   * The address of the site's SVG icon, such as `/favicon.svg`. When given,
   * every page's head links it; the caller writes the file.
   */
  readonly faviconHref?: string;
  /**
   * When `true`, every page's head carries the business's structured data:
   * one `<script type="application/ld+json">` data block, which a browser
   * never runs (`structuredData`). Off unless asked for.
   */
  readonly structuredData?: boolean;
  /**
   * The published site's address: an `https://` origin, such as
   * `https://example.com`. When given, every page's head carries its
   * canonical link, `og:url`, `og:image` when the page's `seo` names an
   * image, and the structured data's `url`. Off unless given, and refused in
   * preview mode: a preview never claims the site's address.
   */
  readonly siteUrl?: string;
  /**
   * When `true`, the page is for a preview link: every page carries a
   * visible "Preview by Taban Digital" banner, first in the body, and
   * `<meta name="robots" content="noindex, nofollow">` in its head. Off
   * unless asked for, and refused in publish mode: a published page never
   * carries either.
   */
  readonly previewLink?: boolean;
  /**
   * Set when the page is shown inside the team app's preview frame, a
   * sandbox without popups. Links to the site's own pages then go
   * to the preview's page for them, in the top window; links within the page
   * stay in the frame; and every other link (another site, a phone number, a
   * booking page) opens in a new window by default, which the sandbox
   * refuses, so a click in the preview never leaves for another host.
   */
  readonly frame?: PreviewFrame;
}

/** How a page in the team app's preview frame links to the site's pages. */
export interface PreviewFrame {
  /** The address of the preview showing the page with this slug. */
  readonly pageHref: (slug: string) => string;
}

/** Everything a component may read while a page renders. */
export interface RenderState {
  readonly site: SiteFile;
  readonly page: Page;
  readonly context: RenderContext;
  readonly placeholders: WeakMap<Placeholder, string>;
}

/** Where a section sits on its page. */
export interface SectionPosition {
  /** The section's id, which its heading's id is built from. */
  readonly id: string;
  /** The first visible section: its heading is the page's `h1`. */
  readonly first: boolean;
  /**
   * The tone the section is drawn on, from where it sits (`sectionTones`).
   * Left out, it is the background.
   */
  readonly tone?: Tone;
}

export const RenderStateContext = createContext<RenderState | null>(null);
export const SectionPositionContext = createContext<SectionPosition | null>(
  null,
);

/** The render state. Throws outside `renderPage`. */
export function useRenderState(): RenderState {
  const state = useContext(RenderStateContext);
  if (state === null) {
    throw new Error("A section component was rendered outside renderPage.");
  }
  return state;
}

/** The enclosing section's position, or null outside a section. */
export function useSectionPosition(): SectionPosition | null {
  return useContext(SectionPositionContext);
}
