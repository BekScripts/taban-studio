/**
 * The team app's services: the one place it talks to the API.
 *
 * Build them once per request with `createServices`. Nothing here is shared
 * between requests and nothing is cached: each user's token goes only into
 * the client built for their request.
 */
import { createApiClient } from "@taban/api-client";
import type {
  ClientDetail,
  ClientOut,
  components,
  IntakeDetail,
  Me,
  NewClientIn,
  Problem,
  SaveIntakeIn,
} from "@taban/api-client";

import { failureOf } from "./outcome.ts";
import type { Outcome } from "./outcome.ts";

type Schemas = components["schemas"];

/** A site, as the API returns it: its name, client and current version's id. */
export type SiteOut = Schemas["SiteOut"];
/** A site with its current version, file included, from `GET /v1/sites/{site_id}`. */
export type SiteDetail = Schemas["SiteDetail"];
/** One saved version of a site, with its site file. */
export type SiteVersionOut = Schemas["SiteVersionOut"];
/** One saved version of a site, without its site file. */
export type SiteVersionSummaryOut = Schemas["SiteVersionSummaryOut"];
/** A new site, for `POST /v1/clients/{client_id}/sites`. */
export type NewSiteIn = Schemas["NewSiteIn"];
/** A site file to save as a site's new current version. */
export type NewVersionIn = Schemas["NewVersionIn"];
/** A theme choice to check, for `POST /v1/themes/contrast`. */
export type ThemeContrastIn = Schemas["ThemeContrastIn"];
/** Whether a theme choice can be saved, and the ways to make it saveable. */
export type ThemeContrastOut = Schemas["ThemeContrastOut"];

/** The most a call to the API may take, from sending to the last byte. */
export const API_DEADLINE_MS = 10_000;

/** Where the signed-in user's access token comes from, for one request. */
export interface TokenSource {
  /** The access token, or undefined when nobody is signed in. */
  readonly token: () => Promise<string | undefined>;
  /**
   * Refreshes the session once and returns the new token. Present only where
   * the new session can be saved (a route handler); absent in a page render,
   * which cannot write cookies.
   */
  readonly refresh?: (() => Promise<string | undefined>) | undefined;
}

export interface ServicesOptions {
  /** The API's base URL. */
  readonly apiUrl: string;
  /** The signed-in user's tokens for this request. */
  readonly tokens: TokenSource;
  /** The fetch to send with; the global one when omitted. Tests pass a fake. */
  readonly fetch?: ((request: Request) => Promise<Response>) | undefined;
  /** The deadline for each call, in milliseconds. */
  readonly deadlineMs?: number | undefined;
}

/** Everything a screen can ask the API for. */
export interface Services {
  /** The signed-in team member. */
  readonly getMe: () => Promise<Outcome<Me>>;
  /** The leads and active clients, newest first. */
  readonly listClients: () => Promise<Outcome<readonly ClientOut[]>>;
  /** Adds a client in the signed-in member's name. */
  readonly createClient: (client: NewClientIn) => Promise<Outcome<ClientOut>>;
  /** A client and its sites. */
  readonly getClient: (clientId: string) => Promise<Outcome<ClientDetail>>;
  /** A client's current intake and what it lacks. */
  readonly getIntake: (clientId: string) => Promise<Outcome<IntakeDetail>>;
  /** Saves a client's intake as its new current version. */
  readonly saveIntake: (
    clientId: string,
    save: SaveIntakeIn,
  ) => Promise<Outcome<IntakeDetail>>;
  /** Adds a site to a client. */
  readonly createSite: (
    clientId: string,
    site: NewSiteIn,
  ) => Promise<Outcome<SiteOut>>;
  /** A site and its current version, site file included. */
  readonly getSite: (siteId: string) => Promise<Outcome<SiteDetail>>;
  /** One version of a site, with its site file. */
  readonly getSiteVersion: (
    siteId: string,
    versionId: string,
  ) => Promise<Outcome<SiteVersionOut>>;
  /**
   * The site's newest version, without its file, or null before the first
   * save. Every save, a restore included, makes a new version the current
   * one, so the newest is the current: the preview asks this to see whether
   * it is up to date.
   */
  readonly latestSiteVersion: (
    siteId: string,
  ) => Promise<Outcome<SiteVersionSummaryOut | null>>;
  /**
   * Saves a site file as the site's new current version. The API checks the
   * file; a stale base is refused with `site_version.conflict`.
   */
  readonly saveSiteVersion: (
    siteId: string,
    save: NewVersionIn,
  ) => Promise<Outcome<SiteVersionOut>>;
  /**
   * Whether a theme, palette and colour overrides can be saved, by the site
   * file's own rules, and the ways to make them saveable. Stores nothing.
   */
  readonly checkThemeContrast: (
    theme: ThemeContrastIn,
  ) => Promise<Outcome<ThemeContrastOut>>;
}

interface Sent<T> {
  readonly data?: T | undefined;
  readonly error?: Problem | undefined;
  readonly response: Response;
}

/** Builds the services for one request. */
export function createServices(options: ServicesOptions): Services {
  const send = options.fetch ?? ((request: Request) => fetch(request));
  const deadline = options.deadlineMs ?? API_DEADLINE_MS;
  const client = createApiClient({
    baseUrl: options.apiUrl,
    getAccessToken: options.tokens.token,
    fetch: (request) => withDeadline(send, request, deadline),
  });
  const tokens = options.tokens;
  const clientPath = (clientId: string) => ({
    params: { path: { client_id: clientId } },
  });
  const sitePath = (siteId: string) => ({
    params: { path: { site_id: siteId } },
  });
  return {
    getMe: () => call(tokens, () => client.GET("/v1/me")),
    listClients: async () => {
      const outcome = await call(tokens, () => client.GET("/v1/clients"));
      return outcome.ok ? { ok: true, data: outcome.data.items } : outcome;
    },
    createClient: (body) =>
      call(tokens, () => client.POST("/v1/clients", { body })),
    getClient: (clientId) =>
      call(tokens, () =>
        client.GET("/v1/clients/{client_id}", clientPath(clientId)),
      ),
    getIntake: (clientId) =>
      call(tokens, () =>
        client.GET("/v1/clients/{client_id}/intake", clientPath(clientId)),
      ),
    saveIntake: (clientId, body) =>
      call(tokens, () =>
        client.POST("/v1/clients/{client_id}/intake/versions", {
          ...clientPath(clientId),
          body,
        }),
      ),
    createSite: (clientId, body) =>
      call(tokens, () =>
        client.POST("/v1/clients/{client_id}/sites", {
          ...clientPath(clientId),
          body,
        }),
      ),
    getSite: (siteId) =>
      call(tokens, () => client.GET("/v1/sites/{site_id}", sitePath(siteId))),
    getSiteVersion: (siteId, versionId) =>
      call(tokens, () =>
        client.GET("/v1/sites/{site_id}/versions/{version_id}", {
          params: { path: { site_id: siteId, version_id: versionId } },
        }),
      ),
    latestSiteVersion: async (siteId) => {
      const outcome = await call(tokens, () =>
        client.GET("/v1/sites/{site_id}/versions", {
          params: { path: { site_id: siteId }, query: { limit: 1 } },
        }),
      );
      return outcome.ok
        ? { ok: true, data: outcome.data.items[0] ?? null }
        : outcome;
    },
    saveSiteVersion: (siteId, body) =>
      call(tokens, () =>
        client.POST("/v1/sites/{site_id}/versions", {
          ...sitePath(siteId),
          body,
        }),
      ),
    checkThemeContrast: (body) =>
      call(tokens, () => client.POST("/v1/themes/contrast", { body })),
  };
}

/**
 * Sends a request, giving up once `deadline` milliseconds have passed.
 *
 * The deadline is a plain timer raced against the send, not only an abort
 * signal: Node holds `AbortSignal.timeout` and a Request's own signal weakly,
 * so a request nobody else holds on to could be garbage collected with its
 * signal and never time out. The abort still cancels a real request.
 */
async function withDeadline(
  send: (request: Request) => Promise<Response>,
  request: Request,
  deadline: number,
): Promise<Response> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const reason = new DOMException(
        "The API did not answer in time.",
        "TimeoutError",
      );
      controller.abort(reason);
      reject(reason);
    }, deadline);
  });
  try {
    return await Promise.race([
      send(
        new Request(request, {
          // Never cached by Next.js or anything else: every answer is per user.
          cache: "no-store",
          signal: AbortSignal.any([request.signal, controller.signal]),
        }),
      ),
      expired,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Makes one call, refreshing the session once and retrying once if the API
 * says the token expired and this request can save a new session.
 */
export async function call<T>(
  tokens: TokenSource,
  attempt: () => Promise<Sent<T>>,
): Promise<Outcome<T>> {
  const first = await once(attempt);
  if (
    first.ok ||
    first.failure.kind !== "session-expired" ||
    tokens.refresh === undefined
  ) {
    return first;
  }
  const fresh = await tokens.refresh().catch(() => undefined);
  if (fresh === undefined) return { ok: false, failure: { kind: "sign-in" } };
  return once(attempt);
}

async function once<T>(attempt: () => Promise<Sent<T>>): Promise<Outcome<T>> {
  let sent: Sent<T>;
  try {
    sent = await attempt();
  } catch {
    // Refused, timed out, or the deadline passed: the API did not answer.
    return { ok: false, failure: { kind: "api-unreachable" } };
  }
  if (sent.response.ok && sent.data !== undefined)
    return { ok: true, data: sent.data };
  return { ok: false, failure: failureOf(sent.error) };
}
