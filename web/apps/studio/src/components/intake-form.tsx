"use client";

/**
 * The intake form. It posts to a server action through `useActionState`, so
 * it works with JavaScript off, and a refused save comes back with
 * everything typed.
 *
 * Each fact records its state the same way: a value typed is known; empty
 * with "doesn't have one" ticked is not applicable; empty is not known yet.
 * One column, sections in the order of a conversation with the client, a
 * jump list to each, and a Save bar that stays at the bottom of the screen,
 * so a draft can be saved at any moment from a phone.
 *
 * It holds no token and fetches nothing; the action runs on the server.
 */
import type { ReactNode } from "react";
import { useActionState, useEffect, useRef, useState } from "react";

import type { IntakeFormState } from "../lib/intake-form.ts";
import {
  ADDRESS_PARTS,
  DAYS,
  MAX_LINKS,
  MAX_SERVICES,
  NONE_LABELS,
  PACKAGES,
  SERVES,
  fieldId,
} from "../lib/intake-form.ts";
import { BUSINESS_KINDS } from "../lib/labels.ts";

import styles from "./form.module.css";
import { FormFailure } from "./form-failure.tsx";
import { SavedLine, Working } from "./form-status.tsx";
import intake from "./intake-form.module.css";
import { Answered, Select } from "./select.tsx";
import type { Unloaded } from "./unloaded.tsx";
import { UnloadedPage } from "./unloaded.tsx";

const SECTIONS = [
  ["business", "Business"],
  ["contact", "Contact"],
  ["services", "Services"],
  ["hours", "Hours"],
  ["presence", "Online"],
  ["package", "Package"],
  ["notes", "Notes"],
] as const;

const LABELS: ReadonlyMap<string, string> = new Map([
  ["business.name", "Business name"],
  ["business.trade", "What they do, in a word or two"],
  ["business.kind", "Kind of business"],
  ["business.serves", "Where they meet customers"],
  ["business.address", "Address"],
  ["business.service_areas", "Places they travel to"],
  ["contact.phone", "Public phone number"],
  ["contact.lead_email", "Email address where leads go"],
  ["contact.booking_url", "Online booking link"],
  ["contact.order_url", "Online ordering link"],
  ["hours", "Hours"],
  ["hours.note", "A note about the hours"],
  ["presence.website", "Existing website"],
  ["presence.facebook", "Facebook page"],
  ["presence.google_business_profile", "Google Business Profile"],
  ["presence.instagram", "Instagram profile"],
  ["package", "Package sold"],
  ["notes", "Notes"],
  ["intake", "The intake"],
]);

/** What a field is called in the error summary. */
function labelFor(name: string): string {
  const own = LABELS.get(name);
  if (own !== undefined) return own;
  const parts = name.split(".");
  if (parts[0] === "services") {
    return `Service ${String(Number(parts[1]) + 1)}, ${parts[2] ?? "name"}`;
  }
  if (parts[1] === "other_links") {
    return `Other link ${String(Number(parts[2]) + 1)}, ${parts[3] ?? "link"}`;
  }
  if (parts[0] === "hours") {
    return DAYS.find(([day]) => day === parts[1])?.[1] ?? "Hours";
  }
  if (parts[1] === "address") {
    return ADDRESS_PARTS.find(([part]) => part === parts[2])?.[1] ?? "Address";
  }
  return name;
}

const WHEN = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

/** One string, so the page's text reads as a sentence without markers. */
function conflictMessage(
  conflict: NonNullable<IntakeFormState["conflict"]>,
): string {
  const when = WHEN.format(new Date(conflict.savedAt));
  return `Version ${String(conflict.number)} was saved at ${when} UTC, after you opened this form. Nothing you typed has been saved, and it's all still below.`;
}

function savedMessage(saved: NonNullable<IntakeFormState["saved"]>): string {
  const missing =
    saved.missing === 0
      ? "It has everything it needs."
      : `${String(saved.missing)} ${saved.missing === 1 ? "fact" : "facts"} still missing before it's complete.`;
  return `Saved as version ${String(saved.number)}. ${missing}`;
}

export interface IntakeFormProps {
  readonly action: (
    previous: IntakeFormState,
    form: FormData,
  ) => Promise<IntakeFormState>;
  readonly initial: IntakeFormState;
  readonly clientId: string;
  /**
   * The number of the version the form was opened from, if there is one.
   * Undefined when the page couldn't load it: then the form doesn't say.
   */
  readonly version: number | null | undefined;
  /** This page's address, for a save with JavaScript off. */
  readonly postTo?: string | undefined;
  /** Set when the page couldn't load: see `unloaded.tsx`. */
  readonly unloaded?: Unloaded | undefined;
}

export function IntakeForm({
  action,
  initial,
  clientId,
  version,
  postTo,
  unloaded,
}: IntakeFormProps) {
  const [first] = useState(initial);
  const [state, formAction, pending] = useActionState(action, first, postTo);
  const { values, errors, rows, conflict, failure, saved } = state;
  const alert = useRef<HTMLDivElement>(null);
  const said = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (alert.current === null) said.current?.focus();
    else alert.current.focus();
  }, [state]);
  // The version being changed: the last one saved here, once one is. It stays
  // known through a refusal after it, whose answer doesn't say.
  const [number, setNumber] = useState(version);
  if (saved !== undefined && saved.number !== number) setNumber(saved.number);
  const wrong = Object.keys(errors);
  if (unloaded !== undefined && state === first) return unloaded.problem;

  const value = (name: string) => values[name] ?? "";
  const ticked = (name: string) => values[name] === "on";
  const described = (name: string, hint?: string) => {
    const ids = [
      hint,
      errors[name] === undefined ? undefined : `${fieldId(name)}-error`,
    ].filter((id) => id !== undefined);
    return {
      "aria-invalid": errors[name] === undefined ? undefined : true,
      "aria-describedby": ids.length > 0 ? ids.join(" ") : undefined,
    } as const;
  };
  const message = (name: string) =>
    errors[name] === undefined ? null : (
      <p id={`${fieldId(name)}-error`} className={styles.error}>
        {errors[name]}
      </p>
    );

  /** A text fact, with its "doesn't have one" box where it has one. */
  const text = (
    name: string,
    options: {
      readonly label?: string;
      readonly hint?: string;
      readonly type?: "text" | "email" | "tel" | "url";
      readonly maxLength: number;
    },
  ): ReactNode => {
    const id = fieldId(name);
    const hintId = options.hint === undefined ? undefined : `${id}-hint`;
    const none = NONE_LABELS.get(name);
    return (
      <div className={styles.field}>
        <label htmlFor={id} className={styles.label}>
          {options.label ?? labelFor(name)}
        </label>
        {options.hint === undefined ? null : (
          <p id={hintId} className={styles.hint}>
            {options.hint}
          </p>
        )}
        {message(name)}
        <input
          id={id}
          name={name}
          type={options.type ?? "text"}
          inputMode={
            options.type === "tel"
              ? "tel"
              : options.type === "email"
                ? "email"
                : options.type === "url"
                  ? "url"
                  : undefined
          }
          className={styles.input}
          defaultValue={value(name)}
          maxLength={options.maxLength}
          autoComplete="off"
          {...described(name, hintId)}
        />
        {none === undefined ? null : box(`${name}.none`, none)}
      </div>
    );
  };

  const box = (name: string, label: string): ReactNode => (
    <label className={styles.choice}>
      <input type="checkbox" name={name} defaultChecked={ticked(name)} />
      {label}
    </label>
  );

  /** One of a few options, or not known yet. */
  const radios = (
    name: string,
    options: ReadonlyMap<string, string>,
  ): ReactNode => (
    <fieldset
      id={fieldId(name)}
      className={styles.choices}
      {...described(name)}
    >
      <legend>{labelFor(name)}</legend>
      {message(name)}
      {[["", "Not known yet"] as const, ...options].map(([option, label]) => (
        <label key={option} className={styles.choice}>
          <input
            type="radio"
            name={name}
            value={option}
            defaultChecked={value(name) === option}
          />
          {label}
        </label>
      ))}
    </fieldset>
  );

  const form = (
    <form action={formAction} className={styles.form} noValidate>
      <input type="hidden" name="client_id" value={clientId} />
      <input type="hidden" name="base_version_id" value={state.base} />
      <input type="hidden" name="services.count" value={rows.services} />
      <input
        type="hidden"
        name="presence.other_links.count"
        value={rows.links}
      />
      {/* Enter in a field presses the form's first submit button: make that a
          plain save, never "save mine over theirs" or "add rows". */}
      <button
        type="submit"
        name="intent"
        value="save"
        className={intake.default}
        tabIndex={-1}
        aria-hidden="true"
      >
        Save
      </button>

      <p className={intake.intro}>
        Save as often as you like: a half-finished intake is a draft.{" "}
        {number === null
          ? "Nothing is saved yet."
          : number === undefined
            ? null
            : `You're changing version ${String(number)}.`}
      </p>
      {failure === undefined ? null : (
        <FormFailure failure={failure} ref={alert} />
      )}
      {conflict === undefined ? null : (
        <div
          ref={alert}
          role="alert"
          tabIndex={-1}
          autoFocus
          className={intake.conflict}
          aria-labelledby="conflict-title"
        >
          <h2 id="conflict-title">Someone else saved this intake</h2>
          <p>{conflictMessage(conflict)}</p>
          <p>
            <a
              href={`/clients/${clientId}/intake`}
              target="_blank"
              rel="noopener"
            >
              Open their version in a new tab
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
            Their version stays in the history either way.
          </p>
        </div>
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
            Nothing was saved. Check {wrong.length === 1 ? "this" : "these"}{" "}
            first
          </h2>
          <ul>
            {wrong.map((name) => (
              <li key={name}>
                <a href={`#${fieldId(name)}`}>
                  {labelFor(name)}: {errors[name]}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
      <nav aria-label="Sections of the intake" className={intake.jump}>
        <ul>
          {SECTIONS.map(([id, label]) => (
            <li key={id}>
              <a href={`#section-${id}`}>{label}</a>
            </li>
          ))}
        </ul>
      </nav>

      <section
        id="section-business"
        aria-labelledby="business-title"
        className={intake.section}
      >
        <h2 id="business-title">Business</h2>
        {text("business.name", { maxLength: 100 })}
        {text("business.trade", {
          hint: "As a customer would say it: plumber, nail salon, food truck.",
          maxLength: 60,
        })}
        <div className={styles.field}>
          <label htmlFor="business-kind" className={styles.label}>
            {labelFor("business.kind")}
          </label>
          {message("business.kind")}
          <Answered by={state}>
            <Select
              id="business-kind"
              name="business.kind"
              className={styles.input}
              defaultValue={value("business.kind")}
              {...described("business.kind")}
            >
              <option value="">Not known yet</option>
              {[...BUSINESS_KINDS].map(([kind, label]) => (
                <option key={kind} value={kind}>
                  {label}
                </option>
              ))}
            </Select>
          </Answered>
        </div>
        {radios("business.serves", SERVES)}
        <fieldset
          id="business-address"
          className={styles.choices}
          {...described("business.address", "business-address-hint")}
        >
          <legend>{labelFor("business.address")}</legend>
          <p id="business-address-hint" className={styles.hint}>
            Where customers visit. Leave it empty if nobody has asked yet.
          </p>
          {message("business.address")}
          <div className={intake.parts}>
            {ADDRESS_PARTS.map(([part, label]) => {
              const name = `business.address.${part}`;
              return (
                <div key={part} className={styles.field}>
                  <label htmlFor={fieldId(name)} className={styles.label}>
                    {label}
                  </label>
                  {message(name)}
                  <input
                    id={fieldId(name)}
                    name={name}
                    className={styles.input}
                    defaultValue={value(name)}
                    maxLength={part === "country" ? 2 : 80}
                    autoComplete="off"
                    {...described(name)}
                  />
                </div>
              );
            })}
          </div>
          {box("business.address.none", "No public address")}
        </fieldset>
        <div className={styles.field}>
          <label htmlFor="business-service_areas" className={styles.label}>
            {labelFor("business.service_areas")}
          </label>
          <p id="business-service_areas-hint" className={styles.hint}>
            One place per line.
          </p>
          {message("business.service_areas")}
          <textarea
            id="business-service_areas"
            name="business.service_areas"
            className={styles.input}
            defaultValue={value("business.service_areas")}
            {...described(
              "business.service_areas",
              "business-service_areas-hint",
            )}
          />
        </div>
      </section>

      <section
        id="section-contact"
        aria-labelledby="contact-title"
        className={intake.section}
      >
        <h2 id="contact-title">Contact</h2>
        {text("contact.phone", {
          type: "tel",
          hint: "A US number with its area code, or + and the country code.",
          maxLength: 40,
        })}
        {text("contact.lead_email", {
          type: "email",
          hint: "The client's own address. Quote requests go here.",
          maxLength: 254,
        })}
        {text("contact.booking_url", {
          type: "url",
          hint: "Starting with https://.",
          maxLength: 2048,
        })}
        {text("contact.order_url", {
          type: "url",
          hint: "Starting with https://.",
          maxLength: 2048,
        })}
      </section>

      <section
        id="section-services"
        aria-labelledby="services-title"
        className={intake.section}
      >
        <h2 id="services-title">Services</h2>
        <p className={styles.hint}>To remove a service, clear its name.</p>
        {message("services")}
        <ol id="services" className={intake.rows}>
          {Array.from({ length: rows.services }, (_, index) => {
            const at = `services.${String(index)}`;
            return (
              <li key={at} className={intake.row}>
                <fieldset className={styles.choices}>
                  <legend>Service {index + 1}</legend>
                  {text(`${at}.name`, { label: "Name", maxLength: 120 })}
                  {text(`${at}.description`, {
                    label: "What it covers (optional)",
                    maxLength: 300,
                  })}
                  {text(`${at}.price`, {
                    label: "Price, as they say it",
                    hint: "Such as $90, from $45 or Free quote.",
                    maxLength: 24,
                  })}
                  {box(`${at}.price.none`, "They don't publish a price")}
                </fieldset>
              </li>
            );
          })}
        </ol>
        {rows.services < MAX_SERVICES ? (
          <button
            type="submit"
            name="intent"
            value="more"
            className={intake.more}
            disabled={pending}
          >
            Save and add more services
          </button>
        ) : null}
      </section>

      <section
        id="section-hours"
        aria-labelledby="hours-title"
        className={intake.section}
      >
        <h2 id="hours-title">Hours</h2>
        <p id="hours-hint" className={styles.hint}>
          Leave every day empty if nobody has asked yet. Once you fill in a day,
          give every day its times or tick Closed.
        </p>
        {message("hours")}
        <div id="hours" className={intake.days}>
          {DAYS.map(([day, dayName]) => {
            const at = `hours.${day}`;
            const split =
              value(`${at}.opens2`) !== "" || value(`${at}.closes2`) !== "";
            return (
              <fieldset
                key={day}
                id={fieldId(at)}
                className={intake.day}
                {...described(at)}
              >
                <legend>{dayName}</legend>
                {message(at)}
                {box(`${at}.closed`, "Closed")}
                <div className={intake.times}>
                  {time(`${at}.opens`, "Opens")}
                  {time(`${at}.closes`, "Closes")}
                </div>
                <details open={split}>
                  <summary className={intake.summary}>A second period</summary>
                  <div className={intake.times}>
                    {time(`${at}.opens2`, "Opens again")}
                    {time(`${at}.closes2`, "Closes again")}
                  </div>
                </details>
              </fieldset>
            );
          })}
        </div>
        {text("hours.note", {
          hint: "Such as 24/7 emergency call-outs. Optional.",
          maxLength: 200,
        })}
      </section>

      <section
        id="section-presence"
        aria-labelledby="presence-title"
        className={intake.section}
      >
        <h2 id="presence-title">Online</h2>
        {text("presence.website", {
          type: "url",
          hint: "Its address, starting with https:// or http://.",
          maxLength: 2048,
        })}
        {text("presence.facebook", { type: "url", maxLength: 2048 })}
        {text("presence.google_business_profile", {
          type: "url",
          maxLength: 2048,
        })}
        {text("presence.instagram", { type: "url", maxLength: 2048 })}
        <h3 className={intake.subheading}>Other links</h3>
        <ol className={intake.rows}>
          {Array.from({ length: rows.links }, (_, index) => {
            const at = `presence.other_links.${String(index)}`;
            return (
              <li key={at} className={intake.row}>
                <fieldset className={styles.choices}>
                  <legend>Other link {index + 1}</legend>
                  {text(`${at}.label`, {
                    label: "What it is",
                    hint: "Such as Yelp.",
                    maxLength: 30,
                  })}
                  {text(`${at}.url`, {
                    label: "Link",
                    type: "url",
                    maxLength: 2048,
                  })}
                </fieldset>
              </li>
            );
          })}
        </ol>
        {rows.links < MAX_LINKS ? (
          <button
            type="submit"
            name="intent"
            value="more"
            className={intake.more}
            disabled={pending}
          >
            Save and add more links
          </button>
        ) : null}
      </section>

      <section
        id="section-package"
        aria-labelledby="package-title"
        className={intake.section}
      >
        <h2 id="package-title">Package</h2>
        {radios("package", PACKAGES)}
      </section>

      <section
        id="section-notes"
        aria-labelledby="notes-title"
        className={intake.section}
      >
        <h2 id="notes-title">Notes</h2>
        <div className={styles.field}>
          <label htmlFor="notes" className={styles.label}>
            Anything else the site should know
          </label>
          {message("notes")}
          <textarea
            id="notes"
            name="notes"
            className={styles.input}
            defaultValue={value("notes")}
            maxLength={10_000}
            {...described("notes")}
          />
        </div>
      </section>

      <div className={intake.bar}>
        {saved === undefined ? null : (
          <SavedLine ref={said}>{savedMessage(saved)}</SavedLine>
        )}
        <button
          type="submit"
          name="intent"
          value="save"
          className={styles.submit}
          disabled={pending}
        >
          {pending ? "Saving…" : "Save"}
        </button>
        <Working pending={pending}>Saving…</Working>
        <a href={`/clients/${clientId}/intake`}>View the intake</a>
      </div>
    </form>
  );
  return unloaded === undefined ? (
    form
  ) : (
    <UnloadedPage title={unloaded.title}>{form}</UnloadedPage>
  );

  function time(name: string, label: string): ReactNode {
    return (
      <div className={styles.field}>
        <label htmlFor={fieldId(name)} className={styles.label}>
          {label}
        </label>
        <input
          id={fieldId(name)}
          name={name}
          type="time"
          className={styles.input}
          defaultValue={value(name)}
          maxLength={5}
        />
      </div>
    );
  }
}
