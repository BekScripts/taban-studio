import type { ReactNode } from "react";
import type { Section as SiteSection } from "@solise/site-types";

import { SectionPositionContext, useRenderState } from "./context.tsx";
import { About } from "./sections/about.tsx";
import { BeforeAfter } from "./sections/before-after.tsx";
import { Booking } from "./sections/booking.tsx";
import { CtaBand } from "./sections/cta-band.tsx";
import { Faq } from "./sections/faq.tsx";
import { Gallery } from "./sections/gallery.tsx";
import { Hero } from "./sections/hero.tsx";
import { Location } from "./sections/location.tsx";
import { PriceList } from "./sections/price-list.tsx";
import { Highlights } from "./sections/highlights.tsx";
import { QuoteForm } from "./sections/quote-form.tsx";
import { Reviews } from "./sections/reviews.tsx";
import { ServiceAreaHours } from "./sections/service-area-hours.tsx";
import { Services } from "./sections/services.tsx";
import { Team } from "./sections/team.tsx";
import { Video } from "./sections/video.tsx";
import { sectionTones } from "./tones.ts";

/** Unreachable while the switch below covers every section type. */
function unknownSection(section: never): never {
  throw new Error(`No component for section ${JSON.stringify(section)}.`);
}

/**
 * One section, drawn by its type's component. The switch covers every type:
 * a new section type in the schema fails the type check here until it has a
 * component.
 */
export function PageSection({
  section,
}: {
  readonly section: SiteSection;
}): ReactNode {
  switch (section.type) {
    case "hero":
      return <Hero section={section} />;
    case "highlights":
      return <Highlights section={section} />;
    case "services":
      return <Services section={section} />;
    case "about":
      return <About section={section} />;
    case "cta_band":
      return <CtaBand section={section} />;
    case "service_area_hours":
      return <ServiceAreaHours section={section} />;
    case "reviews":
      return <Reviews section={section} />;
    case "gallery":
      return <Gallery section={section} />;
    case "quote_form":
      return <QuoteForm section={section} />;
    case "booking":
      return <Booking section={section} />;
    case "faq":
      return <Faq section={section} />;
    case "location":
      return <Location section={section} />;
    case "price_list":
      return <PriceList section={section} />;
    case "team":
      return <Team section={section} />;
    case "video":
      return <Video section={section} />;
    case "before_after":
      return <BeforeAfter section={section} />;
    default:
      return unknownSection(section);
  }
}

/**
 * The page's visible sections, in order. A hidden section renders nothing.
 * The first visible one is marked as first, which makes its heading the
 * page's `h1`, and lets a hero there load its picture eagerly. Each is told
 * its tone, so neighbours alternate between the background and the surface.
 */
export function PageSections(): ReactNode {
  const { page } = useRenderState();
  const visible = page.sections.filter((section) => section.hidden !== true);
  const tones = sectionTones(page);
  return visible.map((section, index) => (
    <SectionPositionContext
      key={section.id}
      value={{
        id: section.id,
        first: index === 0,
        tone: tones.get(section.id) ?? "background",
      }}
    >
      <PageSection section={section} />
    </SectionPositionContext>
  ));
}
