/**
 * The panel a page, a list or the preview shows while there is nothing in it
 * yet: one look everywhere, with the way to fill it where there is one.
 */
import type { ReactNode } from "react";

import styles from "./empty.module.css";

export function Empty({
  words,
  children,
}: {
  readonly words: string;
  /** What to do about it: a link the page already has. */
  readonly children?: ReactNode;
}) {
  return (
    <div className={styles.empty}>
      <p>{words}</p>
      {children}
    </div>
  );
}
