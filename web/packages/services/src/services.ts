/**
 * The team app's services: the one place it talks to the API.
 *
 * Build them once per request with `createServices`. Nothing here is shared
 * between requests and nothing is cached: each user's token goes only into
 * the client built for their request.
 */
import { createApiClient } from "@solise/api-client";
import type { Me, Problem } from "@solise/api-client";

import { failureOf } from "./outcome.ts";
import type { Outcome } from "./outcome.ts";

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
  return {
    getMe: () => call(options.tokens, () => client.GET("/v1/me")),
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
