/**
 * The panels every site form shows above its fields: someone else's save,
 * and the summary of what stopped a save. Shared by the content editor and
 * the structure controls, so both behave the same.
 */
import type { Ref } from "react";

import type { ErrorLink } from "../../lib/site-editor/render.ts";
import type { Conflict } from "../../lib/site-editor/state.ts";
import styles from "../form.module.css";

import editor from "./site-editor.module.css";

const WHEN = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

/** One string, so the page's text reads as a sentence without markers. */
function conflictMessage(conflict: Conflict) {
  const when = WHEN.format(new Date(conflict.savedAt));
  return `Version ${String(conflict.number)} was saved at ${when} UTC, after you opened this form. Nothing you typed has been saved, and it's all still below.`;
}

/** Someone saved since the form was opened: open theirs, or save over it. */
export function ConflictPanel({
  conflict,
  newestHref,
  pending,
  ref,
}: {
  readonly conflict: Conflict;
  readonly newestHref: string;
  readonly pending: boolean;
  readonly ref: Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={ref}
      role="alert"
      tabIndex={-1}
      autoFocus
      className={editor.conflict}
      aria-labelledby="conflict-title"
    >
      <h3 id="conflict-title">Someone else saved this site</h3>
      <p>{conflictMessage(conflict)}</p>
      <p>
        <a href={newestHref} target="_blank" rel="noopener">
          Open the newest version in a new tab
        </a>
      </p>
      <input type="hidden" name="overwrite_base" value={conflict.id} />
      <button
        type="submit"
        name="intent"
        value="overwrite"
        className={styles.submit}
        disabled={pending}
      >
        Save mine as the newest version
      </button>
      <p className={styles.hint}>
        Yours replaces theirs, including anything they changed elsewhere in the
        site. Their version stays in the history either way.
      </p>
    </div>
  );
}

/** What stopped a save: each field's problem, linked, and the rest in words. */
export function ErrorSummary({
  errors,
  elsewhere,
  ref,
}: {
  readonly errors: readonly ErrorLink[];
  readonly elsewhere: readonly string[];
  readonly ref: Ref<HTMLDivElement>;
}) {
  const wrong = errors.length + elsewhere.length;
  return (
    <div
      ref={ref}
      role="alert"
      tabIndex={-1}
      autoFocus
      className={styles.summary}
      aria-labelledby="error-summary-title"
    >
      <h3 id="error-summary-title">
        Nothing was saved. Check {wrong === 1 ? "this" : "these"} first
      </h3>
      <ul>
        {errors.map((error) => (
          <li key={error.id}>
            <a href={`#${error.id}`}>{`${error.label}: ${error.message}`}</a>
          </li>
        ))}
        {elsewhere.map((message) => (
          <li key={message}>{message}</li>
        ))}
      </ul>
    </div>
  );
}
