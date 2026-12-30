"use client";

/**
 * Saves a site file chosen from disk as the site's new version: the stopgap
 * until generation and editing save versions themselves. It posts to a
 * server action through `useActionState`, so it works with JavaScript off.
 *
 * The save is based on the version the page shows (`base`), so if someone
 * saved a newer one since, the API refuses it and nothing is lost but the
 * file choice, which a browser never lets a page fill in again. A file the
 * API refuses comes back with what is wrong in it, by place.
 *
 * It holds no token and fetches nothing; the action runs on the server.
 */
import { useActionState, useEffect, useRef } from "react";

import type { VersionFormState } from "../lib/site-forms.ts";
import { EMPTY_VERSION_FORM, NOTE_MAX } from "../lib/site-forms.ts";

import styles from "./form.module.css";
import { FormFailure } from "./form-failure.tsx";

export function SiteVersionForm({
  siteId,
  base,
  action,
}: {
  readonly siteId: string;
  /** The id of the version the page shows, or null before the first save. */
  readonly base: string | null;
  readonly action: (
    previous: VersionFormState,
    form: FormData,
  ) => Promise<VersionFormState>;
}) {
  const [state, formAction, pending] = useActionState(
    action,
    EMPTY_VERSION_FORM,
  );
  const { errors } = state;
  const alert = useRef<HTMLDivElement>(null);
  useEffect(() => {
    alert.current?.focus();
  }, [state]);
  const fileError = errors.site_file;
  const noteError = errors.note;
  const told =
    state.failure !== undefined ||
    state.saved !== undefined ||
    state.conflict === true ||
    fileError !== undefined ||
    noteError !== undefined;

  return (
    <form action={formAction} className={styles.form} noValidate>
      {state.failure === undefined ? null : (
        <FormFailure failure={state.failure} ref={alert} />
      )}
      {!told || state.failure !== undefined ? null : (
        <div
          ref={alert}
          role="alert"
          tabIndex={-1}
          autoFocus
          className={styles.summary}
        >
          {state.saved !== undefined ? (
            <p>
              <strong>{`Saved as version ${String(state.saved)}.`}</strong> The
              preview shows it.
            </p>
          ) : state.conflict === true ? (
            <p>
              <strong>Not saved: a newer version was saved</strong> since this
              page was opened. The preview now shows it. Choose your file again
              to save it over that version.
            </p>
          ) : (
            <ul>
              {fileError === undefined ? null : (
                <li>
                  <a href="#site-file">{fileError}</a>
                </li>
              )}
              {noteError === undefined ? null : (
                <li>
                  <a href="#version-note">{noteError}</a>
                </li>
              )}
            </ul>
          )}
        </div>
      )}
      <input type="hidden" name="site_id" value={siteId} />
      <input type="hidden" name="base_version_id" value={base ?? ""} />
      <div className={styles.field}>
        <label htmlFor="site-file" className={styles.label}>
          Site file
        </label>
        <p id="site-file-hint" className={styles.hint}>
          A <code>.json</code> site file. It&apos;s checked before it&apos;s
          saved.
        </p>
        {fileError === undefined ? null : (
          <p id="site-file-error" className={styles.error}>
            {fileError}
          </p>
        )}
        {state.issues === undefined ? null : (
          <div id="site-file-issues">
            <p className={styles.hint}>
              {state.issueCount === state.issues.length
                ? "What's wrong:"
                : `The first ${String(state.issues.length)} of ${String(state.issueCount)} problems:`}
            </p>
            <ul className={styles.issues}>
              {state.issues.map((issue, index) => (
                <li key={index}>{issue}</li>
              ))}
            </ul>
          </div>
        )}
        <input
          id="site-file"
          name="site_file"
          type="file"
          accept=".json,application/json"
          className={styles.input}
          required
          aria-invalid={fileError === undefined ? undefined : true}
          aria-describedby={[
            "site-file-hint",
            fileError === undefined ? undefined : "site-file-error",
            state.issues === undefined ? undefined : "site-file-issues",
          ]
            .filter((id) => id !== undefined)
            .join(" ")}
        />
      </div>
      <div className={styles.field}>
        <label htmlFor="version-note" className={styles.label}>
          Note (optional)
        </label>
        {noteError === undefined ? null : (
          <p id="version-note-error" className={styles.error}>
            {noteError}
          </p>
        )}
        <input
          id="version-note"
          name="note"
          className={styles.input}
          defaultValue={state.note}
          maxLength={NOTE_MAX}
          autoComplete="off"
          aria-invalid={noteError === undefined ? undefined : true}
          aria-describedby={
            noteError === undefined ? undefined : "version-note-error"
          }
        />
      </div>
      <button type="submit" className={styles.submit} disabled={pending}>
        {pending ? "Saving…" : "Save as a new version"}
      </button>
    </form>
  );
}
