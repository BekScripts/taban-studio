/**
 * What a component may know while a page renders: the render context the
 * caller passed, the site and page, and where in the page it sits.
 */
import { createContext, useContext } from "react";
import type { Page, Placeholder, SiteFile } from "@solise/site-types";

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
}

/**
 * Turns a media id from the site file into an image. Components never build
 * image URLs themselves; the static builder (task 1.4) supplies the real one.
 */
export type MediaResolver = (id: string) => ResolvedImage;

/** How to render: passed to `renderPage` by its caller. */
export interface RenderContext {
  readonly mode: RenderMode;
  readonly resolveMedia: MediaResolver;
  /** The footer's copyright year. Defaults to the current year. */
  readonly year?: number;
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
