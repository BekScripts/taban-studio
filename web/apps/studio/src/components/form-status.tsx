/**
 * What a form says about a save that is on its way, and one that worked: the
 * same line, in the same words and look, in every form of the team app.
 */
import type { ReactNode, Ref } from "react";

import styles from "./form-status.module.css";

/**
 * "Saved as version N. …": the result of the last save. It takes the focus,
 * which is what reads it out: `autoFocus` where the page is loaded again with
 * JavaScript off, and the form's own effect through `ref` otherwise. Draw it
 * only in answer to a save, so nothing takes the focus when a form is opened.
 */
export function SavedLine({
  ref,
  children,
}: {
  readonly ref: Ref<HTMLParagraphElement>;
  readonly children: ReactNode;
}) {
  return (
    <p ref={ref} role="status" tabIndex={-1} autoFocus className={styles.saved}>
      {children}
    </p>
  );
}

/**
 * "Saving…" for a screen reader, while the form's button says it to everyone
 * else. The empty line is there before it has anything to say, or some screen
 * readers miss it.
 */
export function Working({
  pending,
  children,
}: {
  readonly pending: boolean;
  readonly children: string;
}) {
  return (
    <span role="status" className={styles.unseen}>
      {pending ? children : null}
    </span>
  );
}
