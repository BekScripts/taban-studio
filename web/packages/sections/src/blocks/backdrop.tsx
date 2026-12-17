import type { ReactNode } from "react";
import type { ThemeColours } from "@solise/site-types";

import { Image } from "./image.tsx";
/** The solid panels text may sit on over a picture. */
export type PanelName = "background" | "surface" | "primary";

/**
 * A panel that text sits on when it is drawn over an image. axe-core cannot
 * measure contrast against an image, so every panel's contrast is computed
 * instead (`backdrop.test.ts`): the panel is blended at `opacity` over a pure
 * white and a pure black pixel, and each colour drawn on it must reach its
 * minimum against both results, in every theme and every accepted colour
 * override. Every panel is solid today (`opacity: 1`); see the `site-section`
 * skill before making one translucent.
 */
export interface PanelSpec {
  /** The panel's classes: its fill, and the text colour drawn on it. */
  readonly className: string;
  /** The theme colour the panel is filled with. */
  readonly fill: keyof ThemeColours;
  /** The fill's opacity, from 0 to 1. */
  readonly opacity: number;
  /** Each colour drawn on the panel, and the contrast it needs against it. */
  readonly foregrounds: readonly (readonly [keyof ThemeColours, number])[];
}

/** The panels, by the colour they are filled with. */
export const PANELS: Readonly<Record<PanelName, PanelSpec>> = {
  // Headings and body text, muted text, and links and outline buttons in the
  // primary colour.
  background: {
    className: "bg-background text-text",
    fill: "background",
    opacity: 1,
    foregrounds: [
      ["text", 4.5],
      ["muted_text", 4.5],
      ["primary", 4.5],
    ],
  },
  surface: {
    className: "bg-surface text-text",
    fill: "surface",
    opacity: 1,
    foregrounds: [
      ["text", 4.5],
      ["muted_text", 4.5],
      ["primary", 4.5],
    ],
  },
  // Text in on_primary, and the inverse button's on_primary fill.
  primary: {
    className: "bg-primary text-on-primary",
    fill: "primary",
    opacity: 1,
    foregrounds: [["on_primary", 4.5]],
  },
};

export interface BackdropProps {
  /** An image asset's id: the picture behind the panel. */
  readonly mediaId: string;
  /** The panel the content sits on. */
  readonly panel: PanelName;
  /**
   * On phones, show the image below the content instead of behind it; the
   * panel is drawn from the `md:` width up. Content first, then the picture.
   */
  readonly belowOnPhones?: boolean;
  /** Passed to `Image`: the hero's first-screen image. */
  readonly priority?: boolean;
  /** Classes for the frame the image fills: padding, radius, shape. */
  readonly frameClassName?: string;
  /** Classes for the panel: padding, width, alignment, radius. */
  readonly panelClassName?: string;
  readonly children: ReactNode;
}

function join(...classes: readonly (string | undefined)[]): string {
  return classes.filter(Boolean).join(" ");
}

/**
 * Content over an image, held to the text-over-image rule: the content sits
 * on a solid panel from `PANELS`, never straight on the picture. The image
 * fills the frame, cropped to fit, behind the panel.
 */
export function Backdrop({
  mediaId,
  panel,
  belowOnPhones = false,
  priority = false,
  frameClassName,
  panelClassName,
  children,
}: BackdropProps): ReactNode {
  const spec = PANELS[panel];
  if (belowOnPhones) {
    const wide = spec.className
      .split(" ")
      .map((name) => `md:${name}`)
      .join(" ");
    return (
      <div
        className={join(
          "flex flex-col gap-5 md:relative md:isolate md:overflow-hidden",
          frameClassName,
        )}
      >
        <div data-panel={panel} className={join(wide, panelClassName)}>
          {children}
        </div>
        <Image
          mediaId={mediaId}
          priority={priority}
          className="rounded-large md:absolute md:inset-0 md:-z-10 md:h-full md:w-full md:max-w-none md:rounded-none md:object-cover"
        />
      </div>
    );
  }
  return (
    <div className={join("relative isolate overflow-hidden", frameClassName)}>
      <Image mediaId={mediaId} priority={priority} fit="cover" />
      <div data-panel={panel} className={join(spec.className, panelClassName)}>
        {children}
      </div>
    </div>
  );
}
