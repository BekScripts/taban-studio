/**
 * A typed client for the Taban Studio API.
 *
 * The types in `src/generated/` are generated from `contracts/openapi.json`,
 * which is exported from the FastAPI app. Never edit them by hand: change the
 * routes and run `make contracts`. `make check` fails if they are stale.
 *
 * This file is the package's public entry point, and the only place in the
 * workspace that imports `openapi-fetch` or the generated file (ADR 0019).
 *
 * Every error the API returns is a `Problem`; switch on its `code`:
 *
 * ```ts
 * const api = createApiClient({ baseUrl, getAccessToken });
 * const { data, error } = await api.GET("/v1/me");
 * if (error) {
 *   if (error.code === "auth.token_expired") { … refresh the session … }
 * }
 * ```
 */
import createClient from "openapi-fetch";
import type { Client, ClientOptions, Middleware } from "openapi-fetch";

import type { components, paths } from "./generated/openapi.ts";

export type { components, paths } from "./generated/openapi.ts";

/** The body of every error response (RFC 9457 problem details). */
export type Problem = components["schemas"]["Problem"];
/** Every `code` a `Problem` can carry. */
export type ErrorCode = components["schemas"]["ErrorCode"];
/** One field at fault in a `request.invalid` problem. */
export type FieldError = components["schemas"]["FieldError"];
/** The signed-in team member, from `GET /v1/me`. */
export type Me = components["schemas"]["Me"];
/** A client, as the API returns it. */
export type ClientOut = components["schemas"]["ClientOut"];
/** A client with its sites, from `GET /v1/clients/{client_id}`. */
export type ClientDetail = components["schemas"]["ClientDetail"];
/** A client as the team enters it, for `POST /v1/clients`. */
export type NewClientIn = components["schemas"]["NewClientIn"];
/** What kind of business a client is, from the site file's list. */
export type BusinessKind = NewClientIn["business_kind"];
/** A client's current intake and what it lacks, from `GET /v1/clients/{client_id}/intake`. */
export type IntakeDetail = components["schemas"]["IntakeDetail"];
/** An intake, every fact in one of three states. */
export type Intake = components["schemas"]["Intake"];
/** An intake to save, for `POST /v1/clients/{client_id}/intake/versions`. */
export type SaveIntakeIn = components["schemas"]["SaveIntakeIn"];

/** A client for every route in the API. */
export type ApiClient = Client<paths>;

/** Returns the signed-in user's access token, or undefined when nobody is signed in. */
export type AccessTokenSource = () =>
  string | undefined | Promise<string | undefined>;

export interface ApiClientOptions {
  /** Where the API is served, such as `https://api.taban.example`. */
  readonly baseUrl: string;
  /** Called before every request; its token is sent as `Authorization: Bearer …`. */
  readonly getAccessToken: AccessTokenSource;
  /** The fetch to send requests with; the global `fetch` when omitted. */
  readonly fetch?: ClientOptions["fetch"];
}

/** Builds a client that sends the signed-in user's token with every request. */
export function createApiClient(options: ApiClientOptions): ApiClient {
  const client = createClient<paths>(
    options.fetch === undefined
      ? { baseUrl: options.baseUrl }
      : { baseUrl: options.baseUrl, fetch: options.fetch },
  );
  client.use(bearerToken(options.getAccessToken));
  return client;
}

function bearerToken(getAccessToken: AccessTokenSource): Middleware {
  return {
    async onRequest({ request }) {
      const token = await getAccessToken();
      if (token !== undefined && token !== "") {
        request.headers.set("Authorization", `Bearer ${token}`);
      }
      return request;
    },
  };
}
