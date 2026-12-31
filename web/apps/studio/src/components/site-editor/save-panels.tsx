/**
 * What every site form shows about saving: above its fields, someone else's
 * save or the summary of what stopped a save; below them, the bar with the
 * Save button and how the last save went. Shared by the content editor and
 * the structure controls, so both behave the same.
 *
 * All of it comes from the action's state. Nothing here guesses whether there
 * are changes still to save.
 */
import type { Ref } from "react";

import type { ErrorLink } from "../../lib/site-editor/render.ts";
import type { Conflict } from "../../lib/site-editor/state.ts";
import button from "../button.module.css";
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

/**
 * The bar that stays at the bottom of the screen, so a long part can be saved
 * from anywhere in it: how the last save went, then Save with the part's name.
 *
 * "Saved" takes the focus, as the panels above do: `autoFocus` where the page
 * is loaded again with JavaScript off, and the form's own effect through `ref`
 * otherwise. It is drawn only in answer to a save, so nothing takes the focus
 * when a part is opened.
 */
export function SaveBar({
  label,
  saved,
  conflict,
  pending,
  ref,
}: {
  /** The part's name. */
  readonly label: string;
  /** The version the last save made, if it did. */
  readonly saved: number | undefined;
  readonly conflict: Conflict | undefined;
  readonly pending: boolean;
  readonly ref: Ref<HTMLParagraphElement>;
}) {
  return (
    <div className={editor.bar}>
      {saved === undefined ? null : (
        <p
          ref={ref}
          role="status"
          tabIndex={-1}
          autoFocus
          className={editor.saved}
        >
          {`Saved as version ${String(saved)}. The preview shows it.`}
        </p>
      )}
      {conflict === undefined ? null : (
        <p className={editor.notSaved}>
          Not saved: someone else saved a newer version.
        </p>
      )}
      {pending ? <span role="status">Saving…</span> : null}
      <button
        type="submit"
        name="intent"
        value="save"
        className={conflict === undefined ? styles.submit : button.secondary}
        disabled={pending}
      >
        {`Save ${label}`}
      </button>
    </div>
  );
}
