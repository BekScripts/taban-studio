/**
 * The signed-in session: Supabase's cookie session, read and written only on
 * the server (ADR 0020).
 *
 * The browser never talks to Supabase. The session lives in `httpOnly`
 * cookies named `__Host-solise-session` (in chunks `.0`, `.1`, …), which no
 * script can read. This module is the only place that builds a Supabase
 * client, and every client is built for one request and never shared.
 *
 * Two rules matter more than the rest:
 *
 * - Cookie flags are forced here, on every cookie Supabase's client sets or
 *   deletes, rather than through its `cookieOptions`: `@supabase/ssr` 0.12.7
 *   replaces `maxAge` with its own 400-day default.
 * - A Supabase outage never signs anyone out. Only a definite refusal (a 4xx
 *   answer about the session) ends it. A network failure, a timeout or a 5xx
 *   keeps the cookies and reports "unavailable". Every call to Supabase in one
 *   request shares one 5-second deadline.
 */
import "server-only";

import { createServerClient } from "@supabase/ssr";
import type { CookieOptions } from "@supabase/ssr";
import {
  isAuthApiError,
  isAuthRetryableFetchError,
} from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { StudioSettings } from "../settings.ts";

import { REFRESHED_COOKIE, SESSION_COOKIE, SESSION_DAYS } from "./routes.ts";

/** The most all of one request's calls to Supabase may take together. */
export const SUPABASE_DEADLINE_MS = 5_000;

export interface Cookie {
  readonly name: string;
  readonly value: string;
}

/** A cookie to set (or, with `maxAge: 0`, delete) on the response. */
export interface CookieWrite extends Cookie {
  readonly options: CookieOptions;
}

/** The session as one request finds it. */
export type SessionState =
  | {
      readonly kind: "signed-in";
      readonly userId: string;
      readonly writes: readonly CookieWrite[];
      /** The verified access token; empty when only a refresh was asked for. */
      readonly accessToken: string;
    }
  | { readonly kind: "signed-out" }
  | { readonly kind: "ended"; readonly writes: readonly CookieWrite[] }
  | { readonly kind: "unavailable" };

/** Why signing in failed, as the login page says it. */
export type SignInError =
  "credentials" | "rate-limited" | "unavailable" | "unexpected";

/** The flags every session cookie carries, whatever Supabase's client asked for. */
export function cookieOptions(remove: boolean): CookieOptions {
  return {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: remove ? 0 : SESSION_DAYS * 24 * 60 * 60,
  };
}

/** Whether the request carries a session cookie at all. */
export function hasSession(cookies: readonly Cookie[]): boolean {
  return cookies.some((cookie) => isSessionCookie(cookie.name));
}

/** Writes that delete every session cookie the request carries. */
export function endSession(cookies: readonly Cookie[]): CookieWrite[] {
  return cookies
    .filter(
      (cookie) =>
        isSessionCookie(cookie.name) || cookie.name === REFRESHED_COOKIE,
    )
    .map((cookie) => ({
      name: cookie.name,
      value: "",
      options: cookieOptions(true),
    }));
}

function isSessionCookie(name: string): boolean {
  return name === SESSION_COOKIE || name.startsWith(`${SESSION_COOKIE}.`);
}

/**
 * One request's Supabase client, with the cookie writes it asks for held
 * back until the caller knows whether to keep them.
 */
export interface RequestAuth {
  readonly client: SupabaseClient;
  /** Writes Supabase's client asked for, with this app's flags forced on. */
  readonly writes: () => readonly CookieWrite[];
  /** Whether the deadline passed, so any failure is an outage. */
  readonly timedOut: () => boolean;
  /** Stops the deadline timer. */
  readonly done: () => void;
}

/** Builds the Supabase client for one request, over that request's cookies. */
export function requestAuth(
  cookies: readonly Cookie[],
  settings: StudioSettings,
): RequestAuth {
  const pending: CookieWrite[] = [];
  const budget = deadlineFetch(SUPABASE_DEADLINE_MS);
  const client = createServerClient(
    settings.supabaseUrl,
    settings.supabasePublishableKey,
    {
      cookieOptions: { name: SESSION_COOKIE },
      cookies: {
        getAll: () => cookies.map(({ name, value }) => ({ name, value })),
        setAll: (list) => {
          for (const { name, value, options } of list) {
            const remove =
              value === "" ||
              (options.maxAge !== undefined && options.maxAge <= 0);
            pending.push({
              name,
              value: remove ? "" : value,
              options: cookieOptions(remove),
            });
          }
        },
      },
      global: { fetch: budget.fetch },
    },
  );
  return {
    client,
    writes: () => [...pending],
    timedOut: budget.timedOut,
    done: budget.done,
  };
}

/**
 * Finds out whether the request is signed in, refreshing the session when its
 * access token is within 90 seconds of expiry and verifying the token against
 * the project's published keys.
 */
export async function checkSession(
  cookies: readonly Cookie[],
  settings: StudioSettings,
): Promise<SessionState> {
  if (!hasSession(cookies)) return { kind: "signed-out" };
  const auth = requestAuth(cookies, settings);
  try {
    const { data, error } = await auth.client.auth.getClaims();
    if (error === null && data !== null) {
      // The session is loaded and checked by now, so this asks nobody.
      const { data: loaded } = await auth.client.auth.getSession();
      return {
        kind: "signed-in",
        userId: data.claims.sub,
        writes: auth.writes(),
        accessToken: loaded.session?.access_token ?? "",
      };
    }
    if (auth.timedOut() || isOutage(error)) return { kind: "unavailable" };
    return { kind: "ended", writes: endSession(cookies) };
  } catch {
    // Not an answer from Supabase at all: never a reason to sign anyone out.
    return { kind: "unavailable" };
  } finally {
    auth.done();
  }
}

/** Signs in with an email and password, returning the cookies to set or why it failed. */
export async function signIn(
  email: string,
  password: string,
  cookies: readonly Cookie[],
  settings: StudioSettings,
): Promise<
  | { readonly ok: true; readonly writes: readonly CookieWrite[] }
  | { readonly ok: false; readonly error: SignInError }
> {
  const auth = requestAuth(cookies, settings);
  try {
    const { error } = await auth.client.auth.signInWithPassword({
      email,
      password,
    });
    if (error === null) return { ok: true, writes: auth.writes() };
    if (error.code === "over_request_rate_limit" || error.status === 429) {
      return { ok: false, error: "rate-limited" };
    }
    if (auth.timedOut() || isOutage(error))
      return { ok: false, error: "unavailable" };
    if (isAuthApiError(error) && error.status === 400)
      return { ok: false, error: "credentials" };
    return { ok: false, error: "unexpected" };
  } catch {
    return { ok: false, error: "unavailable" };
  } finally {
    auth.done();
  }
}

/**
 * Refreshes the session once. Answers the new cookies, a definite end of the
 * session, or an outage.
 */
export async function refreshSession(
  cookies: readonly Cookie[],
  settings: StudioSettings,
): Promise<SessionState> {
  if (!hasSession(cookies)) return { kind: "signed-out" };
  const auth = requestAuth(cookies, settings);
  try {
    const { data, error } = await auth.client.auth.refreshSession();
    if (error === null && data.user !== null) {
      return {
        kind: "signed-in",
        userId: data.user.id,
        writes: auth.writes(),
        accessToken: data.session?.access_token ?? "",
      };
    }
    if (auth.timedOut() || isOutage(error)) return { kind: "unavailable" };
    return { kind: "ended", writes: endSession(cookies) };
  } catch {
    return { kind: "unavailable" };
  } finally {
    auth.done();
  }
}

/**
 * Signs out this device: revokes the session's refresh token at Supabase if
 * it can be reached, and always deletes the cookies.
 */
export async function signOut(
  cookies: readonly Cookie[],
  settings: StudioSettings,
): Promise<readonly CookieWrite[]> {
  if (hasSession(cookies)) {
    const auth = requestAuth(cookies, settings);
    try {
      await auth.client.auth.signOut({ scope: "local" });
    } catch {
      // Supabase unreachable: the cookies still go. ADR 0020 records the cost.
    } finally {
      auth.done();
    }
  }
  return endSession(cookies);
}

/** The access token in the request's cookies, for a page render to send to the API. */
export async function accessToken(
  cookies: readonly Cookie[],
  settings: StudioSettings,
): Promise<string | undefined> {
  if (!hasSession(cookies)) return undefined;
  const auth = requestAuth(cookies, settings);
  try {
    const { data } = await auth.client.auth.getSession();
    return data.session?.access_token;
  } catch {
    return undefined;
  } finally {
    auth.done();
  }
}

/**
 * Whether a Supabase error means "could not ask", rather than "the answer is
 * no": a network failure, a timeout (408), rate limiting (429) or a 5xx.
 * Only the other answers about a session ever end it.
 */
export function isOutage(error: unknown): boolean {
  if (error === null || error === undefined) return false;
  if (isAuthRetryableFetchError(error)) return true;
  const status = (error as { status?: unknown }).status;
  return (
    typeof status === "number" &&
    (status === 0 || status === 408 || status === 429 || status >= 500)
  );
}

const TIMED_OUT_BODY = JSON.stringify({
  code: 408,
  error_code: "request_timeout",
  msg: "The team app gave up waiting for Supabase.",
});

/**
 * A fetch whose calls all share one deadline.
 *
 * Once the deadline passes, the call in flight is aborted and every later
 * call is answered at once with a 408. auth-js retries network failures and
 * every 5xx for up to 30 seconds, but not a 408, so the request gives up at
 * the deadline instead of 30 seconds later; `timedOut()` then makes whatever
 * error auth-js reports an outage. The timer is a plain
 * one, held strongly, for the reason `@solise/services` gives.
 */
export function deadlineFetch(ms: number): {
  readonly fetch: typeof fetch;
  readonly timedOut: () => boolean;
  readonly done: () => void;
} {
  const controller = new AbortController();
  let expired = false;
  let wake: (() => void) | undefined;
  const deadline = new Promise<"deadline">((resolve) => {
    wake = () => {
      resolve("deadline");
    };
  });
  const timer = setTimeout(() => {
    expired = true;
    controller.abort(
      new DOMException("Supabase did not answer in time.", "TimeoutError"),
    );
    wake?.();
  }, ms);
  const timedOut = (): boolean => expired;
  const timedOutResponse = (): Response =>
    new Response(TIMED_OUT_BODY, {
      status: 408,
      headers: { "Content-Type": "application/json" },
    });
  const budgeted = async (
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1],
  ): Promise<Response> => {
    if (timedOut()) return timedOutResponse();
    const signals = [controller.signal];
    if (init?.signal) signals.push(init.signal);
    try {
      const raced = await Promise.race([
        fetch(input, {
          ...init,
          cache: "no-store",
          signal: AbortSignal.any(signals),
        }),
        deadline,
      ]);
      return raced === "deadline" ? timedOutResponse() : raced;
    } catch (error) {
      // Read through a function: the timer may have changed it during the await.
      if (timedOut()) return timedOutResponse();
      throw error;
    }
  };
  return {
    fetch: budgeted,
    timedOut,
    done: () => {
      clearTimeout(timer);
    },
  };
}
