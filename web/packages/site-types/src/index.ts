/**
 * TypeScript types for the Solise Digitals site file.
 *
 * Generated from `contracts/site-file.schema.json`, which is exported from the
 * Pydantic models in `solise-domain`. Never edit `src/generated/` by hand:
 * change the models and run `make contracts`. `make check` fails if the
 * generated files are stale.
 *
 * This file is the package's public entry point: consumers import from
 * `@solise/site-types` only.
 */
import type { SiteFile } from "./generated/site-file";

export type {
  AboutSection,
  BookingSection,
  Business,
  CtaBandSection,
  FaqItem,
  FaqSection,
  GallerySection,
  HeroSection,
  ImageAsset,
  OpeningHours,
  OpeningPeriod,
  Page,
  Placeholder,
  PostalAddress,
  QuoteFormSection,
  Review,
  ReviewsSection,
  Seo,
  ServiceAreaHoursSection,
  ServiceItem,
  ServicesSection,
  SiteFile,
  SocialLinks,
  Theme,
  VideoAsset,
} from "./generated/site-file";

/** Any section, told apart by its `type`. Derived from the generated types. */
export type Section = SiteFile["pages"][number]["sections"][number];

/** Any media asset, told apart by its `kind`. Derived from the generated types. */
export type MediaAsset = NonNullable<SiteFile["media"]>[number];
