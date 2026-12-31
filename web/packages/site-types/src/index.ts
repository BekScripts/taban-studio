/**
 * TypeScript types for the Taban Studio site file, and the theme catalogue.
 *
 * Generated from `contracts/site-file.schema.json`, `contracts/themes.json` and
 * `contracts/theme-tokens.schema.json`, which are exported from the Pydantic
 * models in `taban-domain`. Never edit `src/generated/` by hand:
 * change the models and run `make contracts`. `make check` fails if the
 * generated files are stale.
 *
 * This file is the package's public entry point: consumers import from
 * `@taban/site-types` only. Value imports carry the `.ts` extension so that
 * Node can run a script that imports this package without a build step.
 */
import type { SiteFile } from "./generated/site-file";

export type {
  AboutSection,
  BookingSection,
  Business,
  Captions,
  CtaBandSection,
  FaqItem,
  FaqSection,
  GallerySection,
  HeroSection,
  HighlightItem,
  HighlightsSection,
  LocationSection,
  PriceGroup,
  PriceItem,
  PriceListSection,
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
  TeamMember,
  TeamSection,
  BeforeAfterPair,
  BeforeAfterSection,
  Theme,
  VideoAsset,
  VideoFile,
  VideoLink,
  VideoSection,
} from "./generated/site-file";

/** Any section, told apart by its `type`. Derived from the generated types. */
export type Section = SiteFile["pages"][number]["sections"][number];

/** An icon a service or a highlight may show: a name from the fixed list. */
export type IconName = NonNullable<
  import("./generated/site-file").HighlightItem["icon"]
>;

/** How sections move as the visitor scrolls: `theme.motion`, `none` when absent. */
export type Motion = NonNullable<SiteFile["theme"]["motion"]>;

/** Any media asset, told apart by its `kind`. Derived from the generated types. */
export type MediaAsset = NonNullable<SiteFile["media"]>[number];

export { siteFileSchema } from "./generated/site-file-schema.ts";
export type { SchemaValue } from "./generated/site-file-schema.ts";
export { themeContrast, themes } from "./generated/themes.ts";
export { palettes } from "./generated/palettes.ts";
export type {
  Palette,
  PaletteId,
  PaletteVariant,
} from "./generated/palettes.ts";
export type {
  ColourRole,
  ContrastCheck,
  ThemeColours,
  ThemeId,
  ThemeLayout,
  ThemeScrim,
  ThemeShape,
  ThemeTokens,
  ThemeTypography,
  TypeScale,
} from "./generated/themes.ts";
