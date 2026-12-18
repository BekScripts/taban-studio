/**
 * What a service call comes back with, and the one place an API error becomes
 * one of a few failures a screen knows how to handle.
 */
import type { ErrorCode, Problem } from "@solise/api-client";

/**
 * Why a call failed, as far as a screen needs to know.
 *
 * - `session-expired`: the token expired and could not be refreshed here; the
 *   screen refreshes the session once and tries once more.
 * - `sign-in`: no valid sign-in; the screen sends the user to sign in.
 * - `not-on-team`: a valid sign-in for someone not on the team.
 * - `unavailable`: the API cannot check sign-ins right now. Never sign out.
 * - `internal`: the API failed; show the request id.
 * - `api-unreachable`: the API did not answer in time, or not with a problem.
 * - `problem`: any other refusal, such as invalid input, for the screen itself.
 */
export type Failure =
  | { readonly kind: "session-expired" }
  | { readonly kind: "sign-in" }
  | { readonly kind: "not-on-team" }
  | { readonly kind: "unavailable"; readonly requestId: string }
  | { readonly kind: "internal"; readonly requestId: string }
  | { readonly kind: "api-unreachable" }
  | { readonly kind: "problem"; readonly problem: Problem };

/** A service call's result: the data, or why there is none. */
export type Outcome<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly failure: Failure };

/** Turns the API's error body into the failure a screen handles. */
export function failureOf(body: unknown): Failure {
  if (!isProblem(body)) return { kind: "api-unreachable" };
  const code: ErrorCode = body.code;
  switch (code) {
    case "auth.token_expired":
      return { kind: "session-expired" };
    case "auth.token_missing":
    case "auth.token_invalid":
      return { kind: "sign-in" };
    case "auth.not_team_member":
      return { kind: "not-on-team" };
    case "auth.unavailable":
      return { kind: "unavailable", requestId: body.request_id };
    case "internal":
      return { kind: "internal", requestId: body.request_id };
    default:
      return { kind: "problem", problem: body };
  }
}

function isProblem(body: unknown): body is Problem {
  if (typeof body !== "object" || body === null) return false;
  const candidate = body as Record<string, unknown>;
  return (
    typeof candidate["code"] === "string" &&
    typeof candidate["request_id"] === "string" &&
    typeof candidate["status"] === "number"
  );
}
