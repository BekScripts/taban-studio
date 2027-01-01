/**
 * A form on a page that couldn't load the rest of itself: the API was down
 * when the page was drawn again after a save with JavaScript off (#114).
 *
 * The page hands each of its forms an `Unloaded` in place of its data. A form
 * that holds the answer to this request's post draws itself, under a heading;
 * any other draws `problem`, so a plain visit shows only what went wrong.
 */
import type { ReactNode } from "react";

/** What a form is given when its page has nothing else to show. */
export interface Unloaded {
  /** The page's heading. */
  readonly title: string;
  /** Shown instead of the form when it has no answer: the page's problem. */
  readonly problem: ReactNode;
}

export function UnloadedPage({
  title,
  part,
  children,
}: {
  readonly title: string;
  /** The part of a site the form edits, for the heading the page gives it. */
  readonly part?: string;
  readonly children: ReactNode;
}) {
  return (
    <section aria-labelledby="unloaded-title">
      <h1 id="unloaded-title">{title}</h1>
      <p>
        The rest of this page couldn&apos;t be loaded. You can still save this
        form once the problem is over.
      </p>
      {part === undefined ? null : <h2>{part}</h2>}
      {children}
    </section>
  );
}

/** The same page when what was typed couldn't be kept: no form, and why. */
export function LostPage({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section aria-labelledby="unloaded-title">
      <h1 id="unloaded-title">{title}</h1>
      {children}
    </section>
  );
}
