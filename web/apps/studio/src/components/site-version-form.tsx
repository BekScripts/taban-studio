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
 * It sits in a disclosure that is open when the site has no version yet, and
 * whenever the form has an answer to show: a closed one would hide the answer
 * and keep it from taking the focus.
 *
 * It holds no token and fetches nothing; the action runs on the server.
 */
import { useActionState, useEffect, useRef } from "react";

import type { VersionFormState } from "../lib/site-forms.ts";
import { EMPTY_VERSION_FORM, NOTE_MAX } from "../lib/site-forms.ts";

import button from "./button.module.css";
import styles from "./form.module.css";
import { FormFailure } from "./form-failure.tsx";
import { SavedLine, Working } from "./form-status.tsx";
import editor from "./site-editor/site-editor.module.css";
import type { Unloaded } from "./unloaded.tsx";
import { UnloadedPage } from "./unloaded.tsx";

export function SiteVersionForm({
  siteId,
  base,
  action,
  className,
  postTo,
  unloaded,
}: {
  readonly siteId: string;
  /**
   * The id of the version the page shows, or null before the first save.
   * Undefined when the page couldn't load: the form keeps the one it posted.
   */
  readonly base: string | null | undefined;
  readonly action: (
    previous: VersionFormState,
    form: FormData,
  ) => Promise<VersionFormState>;
  /** The disclosure's look: the page it sits in lays it out. */
  readonly className?: string | undefined;
  /** This page's address, for a save with JavaScript off. */
  readonly postTo?: string | undefined;
  /** Set when the page couldn't load: see `unloaded.tsx`. */
  readonly unloaded?: Unloaded | undefined;
}) {
  const [state, formAction, pending] = useActionState(
    action,
    EMPTY_VERSION_FORM,
    postTo,
  );
  const { errors } = state;
  const alert = useRef<HTMLDivElement>(null);
  const said = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (alert.current === null) said.current?.focus();
    else alert.current.focus();
  }, [state]);
  const fileError = errors.site_file;
  const noteError = errors.note;
  const refused = fileError !== undefined || noteError !== undefined;
  const told =
    state.failure !== undefined ||
    state.saved !== undefined ||
    state.conflict === true ||
    refused;

  if (unloaded !== undefined && state === EMPTY_VERSION_FORM)
    return unloaded.problem;
  const form = (
    <details open={base === null || told} className={className}>
      <summary>Save a version from a site file</summary>
      <p className={styles.hint}>
        Until generation and editing arrive, a version can be saved from a site
        file on your computer.
      </p>
      <form action={formAction} className={styles.form} noValidate>
        {state.failure === undefined ? null : (
          <FormFailure failure={state.failure} ref={alert} />
        )}
        {state.saved === undefined ? null : (
          <SavedLine ref={said}>
            {`Saved as version ${String(state.saved)}.${unloaded === undefined ? " The preview shows it." : ""}`}
          </SavedLine>
        )}
        {state.conflict === true ? (
          <div
            ref={alert}
            role="alert"
            tabIndex={-1}
            autoFocus
            className={editor.conflict}
            aria-labelledby="file-conflict-title"
          >
            <h3 id="file-conflict-title">Someone else saved this site</h3>
            <p>
              <strong>Not saved: a newer version was saved</strong> since this
              page was opened. The preview now shows it. Choose your file again
              to save it over that version.
            </p>
          </div>
        ) : null}
        {refused ? (
          <div
            ref={alert}
            role="alert"
            tabIndex={-1}
            autoFocus
            className={styles.summary}
          >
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
          </div>
        ) : null}
        <input type="hidden" name="site_id" value={siteId} />
        <input
          type="hidden"
          name="base_version_id"
          value={base === undefined ? (state.base ?? "") : (base ?? "")}
        />
        <div className={styles.field}>
          <label htmlFor="site-file" className={styles.label}>
            Site file
          </label>
          <p id="site-file-hint" className={styles.hint}>
            A <code>.json</code> site file. It&apos;s checked before it&apos;s
            saved.
          </p>
          {state.failure === undefined ? null : (
            <p id="site-file-again" className={styles.hint}>
              A browser can&apos;t keep a chosen file: choose it again.
            </p>
          )}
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
              state.failure === undefined ? undefined : "site-file-again",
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
        <button
          type="submit"
          className={base === null ? button.primary : button.secondary}
          disabled={pending}
        >
          {pending ? "Saving…" : "Save as a new version"}
        </button>
        <Working pending={pending}>Saving…</Working>
      </form>
    </details>
  );
  return unloaded === undefined ? (
    form
  ) : (
    <UnloadedPage title={unloaded.title}>{form}</UnloadedPage>
  );
}
