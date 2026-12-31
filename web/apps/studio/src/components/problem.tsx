/**
 * What a page shows when the API can't give it what it needs: one message per
 * kind of failure, announced to screen readers, with a way to try again.
 * Never signs anyone out.
 */
import type { ShownFailure } from "../lib/respond.ts";
import { safeNext } from "../lib/safe-next.ts";

import link from "./link.module.css";
import styles from "./problem.module.css";

export function Problem({
  failure,
  retry,
}: {
  readonly failure: ShownFailure;
  /** The page to try again, inside the app. */
  readonly retry: string;
}) {
  const { title, body, reference } = describeFailure(failure);
  return (
    <section className={styles.problem} aria-labelledby="problem-title">
      <h1 id="problem-title">{title}</h1>
      <p role="alert">{body}</p>
      {reference === undefined ? null : (
        <p>
          Reference: <code>{reference}</code>
        </p>
      )}
      <p>
        <a href={safeNext(retry)} className={link.alone}>
          Try again
        </a>
      </p>
    </section>
  );
}

/** The words for a failure: a title, a sentence, and a reference to quote. */
export function describeFailure(failure: ShownFailure): {
  title: string;
  body: string;
  reference?: string;
} {
  switch (failure.kind) {
    case "unavailable":
      return {
        title: "We can't check your sign-in right now",
        body: "Try again in a moment. You're still signed in.",
        reference: failure.requestId,
      };
    case "internal":
      return {
        title: "Something went wrong on our side",
        body: "Try again. If it keeps happening, quote the reference below.",
        reference: failure.requestId,
      };
    case "api-unreachable":
      return {
        title: "The Taban Studio API isn't reachable",
        body: "Try again in a moment. You're still signed in.",
      };
    case "problem":
      return {
        title: "That didn't work",
        body: failure.problem.detail,
        reference: failure.problem.request_id,
      };
  }
}
