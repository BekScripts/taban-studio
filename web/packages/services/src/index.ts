/**
 * The team app's services: the one place it talks to the API.
 *
 * Screens build the services for each request with `createServices` and call
 * typed functions such as `getMe()`. Every call returns an `Outcome`: the
 * data, or a `Failure` a screen handles by `kind` (see `outcome.ts`). Only this
 * package imports `@taban/api-client`; ESLint enforces it.
 *
 * Server-only: it handles access tokens, so a client component that imports it
 * fails the build.
 */
import "server-only";

export { API_DEADLINE_MS, call, createServices } from "./services.ts";
export type {
  NewSiteIn,
  NewVersionIn,
  Services,
  ServicesOptions,
  SiteDetail,
  SiteOut,
  SiteVersionOut,
  SiteVersionSummaryOut,
  ThemeContrastIn,
  ThemeContrastOut,
  TokenSource,
} from "./services.ts";
export { failureOf } from "./outcome.ts";
export type { Failure, Outcome } from "./outcome.ts";
export type {
  BusinessKind,
  ClientDetail,
  ClientOut,
  ErrorCode,
  FieldError,
  Intake,
  IntakeDetail,
  Me,
  NewClientIn,
  Problem,
  SaveIntakeIn,
} from "@taban/api-client";
