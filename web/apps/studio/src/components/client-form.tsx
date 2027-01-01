"use client";

/**
 * The new-client form. It posts to a server action through `useActionState`,
 * so it works with JavaScript off: React renders the page again with the
 * action's answer, and a refused post comes back with what was typed, an
 * error summary that takes the focus, and each message tied to its field.
 * Without JavaScript `autoFocus` moves the focus; with it, React honours
 * `autoFocus` only on form controls, so an effect does.
 *
 * It holds no token and fetches nothing; the action runs on the server.
 */
import { useActionState, useEffect, useRef } from "react";

import type { ClientField, ClientFormState } from "../lib/client-form.ts";
import { CLIENT_FIELDS, EMPTY_CLIENT_FORM } from "../lib/client-form.ts";
import { BUSINESS_KINDS } from "../lib/labels.ts";

import styles from "./form.module.css";
import { FormFailure } from "./form-failure.tsx";
import { Working } from "./form-status.tsx";
import { Answered, Select } from "./select.tsx";
import type { Unloaded } from "./unloaded.tsx";
import { UnloadedPage } from "./unloaded.tsx";

const LABELS: Readonly<Record<ClientField, string>> = {
  name: "Business name",
  business_kind: "Kind of business",
  contact_name: "Contact's name (optional)",
  email: "Contact's email (optional)",
  phone: "Contact's phone (optional)",
  notes: "Notes (optional)",
  status: "Status",
};

export function ClientForm({
  action,
  postTo,
  unloaded,
}: {
  readonly action: (
    previous: ClientFormState,
    form: FormData,
  ) => Promise<ClientFormState>;
  /** This page's address, for a save with JavaScript off. */
  readonly postTo?: string | undefined;
  /** Set when the page couldn't load: see `unloaded.tsx`. */
  readonly unloaded?: Unloaded | undefined;
}) {
  const [state, formAction, pending] = useActionState(
    action,
    EMPTY_CLIENT_FORM,
    postTo,
  );
  const { values, errors } = state;
  const alert = useRef<HTMLDivElement>(null);
  useEffect(() => {
    alert.current?.focus();
  }, [state]);
  const wrong = CLIENT_FIELDS.filter((field) => errors[field] !== undefined);
  const described = (field: ClientField, hint?: boolean) => {
    const ids = [
      hint === true ? `${field}-hint` : undefined,
      errors[field] === undefined ? undefined : `${field}-error`,
    ].filter((id) => id !== undefined);
    return {
      "aria-invalid": errors[field] === undefined ? undefined : true,
      "aria-describedby": ids.length > 0 ? ids.join(" ") : undefined,
    } as const;
  };
  const message = (field: ClientField) =>
    errors[field] === undefined ? null : (
      <p id={`${field}-error`} className={styles.error}>
        {errors[field]}
      </p>
    );

  if (unloaded !== undefined && state === EMPTY_CLIENT_FORM)
    return unloaded.problem;
  const form = (
    <form action={formAction} className={styles.form} noValidate>
      {state.failure === undefined ? null : (
        <FormFailure failure={state.failure} ref={alert} />
      )}
      {wrong.length === 0 ? null : (
        <div
          ref={alert}
          role="alert"
          tabIndex={-1}
          autoFocus
          className={styles.summary}
          aria-labelledby="error-summary-title"
        >
          <h2 id="error-summary-title">
            Check {wrong.length === 1 ? "this" : "these"} first
          </h2>
          <ul>
            {wrong.map((field) => (
              <li key={field}>
                <a href={`#${field}`}>{errors[field]}</a>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className={styles.field}>
        <label htmlFor="name" className={styles.label}>
          {LABELS.name}
        </label>
        {message("name")}
        <input
          id="name"
          name="name"
          className={styles.input}
          defaultValue={values.name ?? ""}
          maxLength={200}
          autoComplete="off"
          required
          {...described("name")}
        />
      </div>

      <div className={styles.field}>
        <label htmlFor="business_kind" className={styles.label}>
          {LABELS.business_kind}
        </label>
        {message("business_kind")}
        <Answered by={state}>
          <Select
            id="business_kind"
            name="business_kind"
            className={styles.input}
            defaultValue={values.business_kind ?? ""}
            required
            {...described("business_kind")}
          >
            <option value="" disabled>
              Choose one
            </option>
            {[...BUSINESS_KINDS].map(([kind, label]) => (
              <option key={kind} value={kind}>
                {label}
              </option>
            ))}
          </Select>
        </Answered>
      </div>

      <div className={styles.field}>
        <label htmlFor="contact_name" className={styles.label}>
          {LABELS.contact_name}
        </label>
        {message("contact_name")}
        <input
          id="contact_name"
          name="contact_name"
          className={styles.input}
          defaultValue={values.contact_name ?? ""}
          maxLength={200}
          autoComplete="off"
          {...described("contact_name")}
        />
      </div>

      <div className={styles.field}>
        <label htmlFor="email" className={styles.label}>
          {LABELS.email}
        </label>
        {message("email")}
        <input
          id="email"
          name="email"
          type="email"
          inputMode="email"
          className={styles.input}
          defaultValue={values.email ?? ""}
          maxLength={254}
          autoComplete="off"
          {...described("email")}
        />
      </div>

      <div className={styles.field}>
        <label htmlFor="phone" className={styles.label}>
          {LABELS.phone}
        </label>
        <p id="phone-hint" className={styles.hint}>
          A US number with its area code, or + and the country code.
        </p>
        {message("phone")}
        <input
          id="phone"
          name="phone"
          type="tel"
          inputMode="tel"
          className={styles.input}
          defaultValue={values.phone ?? ""}
          maxLength={40}
          autoComplete="off"
          {...described("phone", true)}
        />
      </div>

      <div className={styles.field}>
        <label htmlFor="notes" className={styles.label}>
          {LABELS.notes}
        </label>
        {message("notes")}
        <textarea
          id="notes"
          name="notes"
          className={styles.input}
          defaultValue={values.notes ?? ""}
          maxLength={10_000}
          {...described("notes")}
        />
      </div>

      <fieldset className={styles.choices} {...described("status")}>
        <legend>{LABELS.status}</legend>
        {message("status")}
        {(
          [
            ["lead", "Lead: not signed yet"],
            ["active", "Active: signed"],
          ] as const
        ).map(([value, label]) => (
          <label key={value} className={styles.choice}>
            <input
              type="radio"
              name="status"
              value={value}
              defaultChecked={(values.status ?? "lead") === value}
            />
            {label}
          </label>
        ))}
      </fieldset>

      <button type="submit" className={styles.submit} disabled={pending}>
        {pending ? "Adding…" : "Add client"}
      </button>
      <Working pending={pending}>Adding…</Working>
    </form>
  );
  return unloaded === undefined ? (
    form
  ) : (
    <UnloadedPage title={unloaded.title}>{form}</UnloadedPage>
  );
}
