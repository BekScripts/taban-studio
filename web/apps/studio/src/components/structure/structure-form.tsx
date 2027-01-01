"use client";

/**
 * The structure controls' form (#36): the Look, the Main button, or a page's
 * section list, drawn from the state the server built. It posts to a server
 * action through `useActionState`, so it works with JavaScript off, and a
 * refused save comes back with every choice made. What it is drawn from is
 * never posted back (`use-part-form.ts`).
 *
 * Every move, add, remove, confirm and colour choice is a submit button that
 * changes the form only; the Save button writes one version.
 *
 * It holds no token and fetches nothing; the action runs on the server.
 */
import { useEffect, useRef } from "react";
import type { Ref } from "react";

import type { Handed, PartAction } from "../../lib/answer.ts";
import type { Unkept } from "../../lib/forms.ts";
import { isUnkept } from "../../lib/forms.ts";
import type {
  ActionView,
  LookView,
  RowView,
  SectionsView,
  StructureState,
} from "../../lib/structure/state.ts";
import { FormFailure, NotKept } from "../form-failure.tsx";
import styles from "../form.module.css";
import { OpenedField } from "../opened-field.tsx";
import { Answered, Select } from "../select.tsx";
import { Field } from "../site-editor/controls.tsx";
import {
  ConflictPanel,
  ErrorSummary,
  SaveBar,
} from "../site-editor/save-panels.tsx";
import editor from "../site-editor/site-editor.module.css";
import type { Unloaded } from "../unloaded.tsx";
import { LostPage, UnloadedPage } from "../unloaded.tsx";
import { usePartForm } from "../use-part-form.ts";

import structure from "./structure.module.css";

export interface StructureFormProps {
  readonly action: PartAction;
  readonly initial: StructureState | Unkept;
  readonly siteId: string;
  /** The site's page showing its newest version, for a conflict. */
  readonly newestHref: string;
  /**
   * This page's address, for a save with JavaScript off. Without it the form
   * posts to the address bar's, and a fragment left there by a link such as
   * "Skip to the form" keeps the browser from focusing the answer.
   */
  readonly postTo?: string;
  /** The Main button's part, for the quote rule's link. */
  readonly actionHref: string;
  /** The version the page opened the form from: see `opened-field.tsx`. */
  readonly opened?: string | undefined;
  /** What this request's action left for the page: see `lib/handed.ts`. */
  readonly handed?: Handed | undefined;
  /** Set when the page couldn't load: see `unloaded.tsx`. */
  readonly unloaded?: Unloaded | undefined;
}

const COLOUR = /^#[0-9a-fA-F]{6}$/;

function ErrorText({
  id,
  error,
}: {
  readonly id: string;
  readonly error: string | undefined;
}) {
  return error === undefined ? null : (
    <p id={`${id}-error`} className={styles.error}>
      {error}
    </p>
  );
}

function described(
  id: string,
  hint: boolean,
  error: string | undefined,
): { readonly "aria-describedby"?: string; readonly "aria-invalid"?: true } {
  const ids = [
    hint ? `${id}-hint` : undefined,
    error === undefined ? undefined : `${id}-error`,
  ].filter((part) => part !== undefined);
  return {
    ...(ids.length > 0 && { "aria-describedby": ids.join(" ") }),
    ...(error !== undefined && { "aria-invalid": true }),
  };
}

/**
 * A colour beside its value: decoration only, the value is in words. An SVG
 * fill, since the content security policy allows no inline style.
 */
function Swatch({ colour }: { readonly colour: string }) {
  return COLOUR.test(colour) ? (
    <svg
      className={structure.swatch}
      viewBox="0 0 24 24"
      width="24"
      height="24"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="0.5" y="0.5" width="23" height="23" rx="4" fill={colour} />
    </svg>
  ) : null;
}

function QuoteLink({ href }: { readonly href: string }) {
  return (
    <p className={structure.next}>
      <a href={href}>Change the main button</a>
    </p>
  );
}

function ColourField({
  view,
  field,
  label,
}: {
  readonly view: LookView;
  readonly field: "primary" | "accent";
  readonly label: string;
}) {
  const id = view.ids[field];
  const error = view.errors[field];
  const value = view.values[field];
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <p id={`${id}-hint`} className={styles.hint}>
        {field === "primary"
          ? "Buttons, links and headings' accents. As # and six hex digits, as #1f6b3a. Leave it empty for the theme's own."
          : "Fills only, never text. As # and six hex digits. Leave it empty for the theme's own."}
      </p>
      <ErrorText id={id} error={error} />
      <div className={structure.colour}>
        <input
          id={id}
          name={view.names[field]}
          defaultValue={value}
          className={styles.input}
          inputMode="text"
          autoComplete="off"
          spellCheck={false}
          maxLength={7}
          {...described(id, true, error)}
        />
        <Swatch colour={value} />
      </div>
    </div>
  );
}

function LookBody({
  view,
  alert,
}: {
  readonly view: LookView;
  readonly alert: Ref<HTMLDivElement> | undefined;
}) {
  const { values, ids, names, errors, panel } = view;
  const paletteKnown =
    values.palette === "" ||
    view.palettes.some((palette) => palette.id === values.palette);
  return (
    <>
      {panel === undefined ? null : (
        <div
          ref={alert}
          role="alert"
          tabIndex={-1}
          autoFocus
          className={structure.panel}
          aria-labelledby="panel-title"
        >
          <h3 id="panel-title">{panel.title}</h3>
          <p>{panel.message}</p>
          <ul className={structure.choices}>
            {panel.choices.map((choice) => (
              <li key={choice.intent}>
                <button
                  type="submit"
                  name="intent"
                  value={choice.intent}
                  className={editor.action}
                >
                  {choice.swatch === undefined ? null : (
                    <Swatch colour={choice.swatch} />
                  )}
                  {choice.label}
                </button>
                {choice.hint === undefined ? null : (
                  <p className={styles.hint}>{choice.hint}</p>
                )}
              </li>
            ))}
          </ul>
          {panel.palettes.length === 0 ? null : (
            <div className={styles.field}>
              <label htmlFor="f-pick-palette" className={styles.label}>
                Or pick another palette
              </label>
              <Select
                id="f-pick-palette"
                name="pick_palette"
                defaultValue=""
                className={styles.input}
              >
                <option value="">The theme&apos;s own colours</option>
                {panel.palettes.map((palette) => (
                  <option key={palette.id} value={palette.id}>
                    {palette.label}
                  </option>
                ))}
              </Select>
              <button
                type="submit"
                name="intent"
                value="pick-palette"
                className={editor.action}
              >
                Use this palette
              </button>
            </div>
          )}
        </div>
      )}

      <fieldset
        id={ids.theme}
        className={styles.choices}
        {...described(ids.theme, false, errors.theme)}
      >
        <legend>Theme</legend>
        <ErrorText id={ids.theme} error={errors.theme} />
        {view.themes.map((theme) => (
          <label key={theme.id} className={styles.choice}>
            <input
              type="radio"
              name={names.theme}
              value={theme.id}
              defaultChecked={values.theme === theme.id}
            />
            {theme.label}
          </label>
        ))}
      </fieldset>

      <div className={styles.field}>
        <label htmlFor={ids.palette} className={styles.label}>
          Palette
        </label>
        <p id={`${ids.palette}-hint`} className={styles.hint}>
          Only the palettes made for the theme are listed. After choosing
          another theme, show its palettes.
        </p>
        <ErrorText id={ids.palette} error={errors.palette} />
        <Select
          id={ids.palette}
          name={names.palette}
          defaultValue={values.palette}
          className={styles.input}
          {...described(ids.palette, true, errors.palette)}
        >
          <option value="">The theme&apos;s own colours</option>
          {paletteKnown ? null : (
            <option value={values.palette}>
              {`${values.palette} (not made for this theme)`}
            </option>
          )}
          {view.palettes.map((palette) => (
            <option key={palette.id} value={palette.id}>
              {palette.label}
            </option>
          ))}
        </Select>
        <button
          type="submit"
          name="intent"
          value="refresh"
          className={editor.action}
        >
          Show palettes for this theme
        </button>
      </div>

      <ColourField view={view} field="primary" label="Primary colour" />
      <ColourField view={view} field="accent" label="Accent colour" />

      <fieldset
        id={ids.motion}
        className={styles.choices}
        {...described(ids.motion, true, errors.motion)}
      >
        <legend>Motion</legend>
        <p id={`${ids.motion}-hint`} className={styles.hint}>
          How sections move as a visitor scrolls. Never for visitors who ask for
          reduced motion.
        </p>
        <ErrorText id={ids.motion} error={errors.motion} />
        {view.motions.map((motion) => (
          <label key={motion.id} className={structure.option}>
            <input
              type="radio"
              name={names.motion}
              value={motion.id}
              defaultChecked={values.motion === motion.id}
            />
            <span>
              <span className={styles.label}>{motion.label}</span>
              <span className={structure.optionHint}>{motion.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
    </>
  );
}

function ActionBody({ view }: { readonly view: ActionView }) {
  const offered = view.choices.filter((choice) => choice.missing === undefined);
  const missing = view.choices.filter((choice) => choice.missing !== undefined);
  return (
    <>
      <fieldset
        id={view.id}
        className={styles.choices}
        {...described(view.id, true, view.error)}
      >
        <legend>What the site&apos;s main buttons ask visitors to do</legend>
        <p id={`${view.id}-hint`} className={styles.hint}>
          Only the actions the site has what it needs for are offered.
        </p>
        <ErrorText id={view.id} error={view.error} />
        {offered.map((choice) => (
          <label key={choice.id} className={styles.choice}>
            <input
              type="radio"
              name={view.name}
              value={choice.id}
              defaultChecked={view.value === choice.id}
            />
            {choice.waiting
              ? `${choice.label} (its link or number is still to fill in)`
              : choice.label}
          </label>
        ))}
      </fieldset>
      {missing.length === 0 ? null : (
        <div className={styles.field}>
          <p className={styles.label}>Not offered yet</p>
          <ul className={structure.notes}>
            {missing.map((choice) => (
              <li
                key={choice.id}
              >{`${choice.label}: ${choice.missing ?? ""}`}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function Row({
  row,
  actionHref,
  alert,
}: {
  readonly row: RowView;
  readonly actionHref: string;
  readonly alert: Ref<HTMLDivElement> | undefined;
}) {
  const name = `${String(row.position)}: ${row.title}`;
  return (
    <li className={editor.item}>
      {row.hidden.map((input) => (
        <input
          key={input.name}
          type="hidden"
          name={input.name}
          value={input.value}
        />
      ))}
      <fieldset
        id={row.id}
        className={editor.group}
        {...described(row.id, false, row.error)}
      >
        <legend>
          {name}
          {row.isNew ? <span className={editor.tag}>New</span> : null}
          {row.visibility.checked ? (
            <span className={editor.tag}>Hidden: not on the site</span>
          ) : null}
        </legend>
        <dl className={structure.facts}>
          <div>
            <dt>Heading</dt>
            <dd>{row.heading}</dd>
          </div>
          <div>
            <dt>Id</dt>
            <dd>{row.sectionId}</dd>
          </div>
        </dl>
        {row.hint === undefined ? null : (
          <p className={styles.hint}>{row.hint}</p>
        )}
        <ErrorText id={row.id} error={row.error} />
        {row.quote && row.error !== undefined ? (
          <QuoteLink href={actionHref} />
        ) : null}

        <div className={styles.field}>
          <label htmlFor={row.layout.id} className={styles.label}>
            Layout
          </label>
          {row.layout.hint === undefined ? null : (
            <p id={`${row.layout.id}-hint`} className={styles.hint}>
              {row.layout.hint}
            </p>
          )}
          <ErrorText id={row.layout.id} error={row.layout.error} />
          <Select
            id={row.layout.id}
            name={row.layout.name}
            defaultValue={row.layout.value}
            className={styles.input}
            {...described(
              row.layout.id,
              row.layout.hint !== undefined,
              row.layout.error,
            )}
          >
            {row.layout.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </div>

        <div className={styles.field}>
          <input
            type="hidden"
            name={row.visibility.shown.name}
            value={row.visibility.shown.value}
          />
          <label className={styles.choice}>
            <input
              type="checkbox"
              id={row.visibility.id}
              name={row.visibility.name}
              defaultChecked={row.visibility.checked}
              {...described(row.visibility.id, false, row.visibility.error)}
            />
            Hide from the site
          </label>
          <ErrorText id={row.visibility.id} error={row.visibility.error} />
          {row.quote && row.visibility.error !== undefined ? (
            <QuoteLink href={actionHref} />
          ) : null}
        </div>

        {row.needs.length === 0 ? null : (
          <div className={structure.needs}>
            <p className={styles.label}>Needed before it can be saved</p>
            {row.needs.map((control) => (
              <Field key={control.path} control={control} />
            ))}
          </div>
        )}

        {row.confirming ? (
          <div
            ref={alert}
            role="alert"
            tabIndex={-1}
            autoFocus
            className={structure.confirm}
            aria-labelledby={`${row.id}-confirm`}
          >
            <p id={`${row.id}-confirm`}>
              {`Remove the ${row.title.startsWith("FAQ") ? row.title : row.title.toLowerCase()} section "${row.heading}"? ${row.isNew ? "It hasn't been saved yet." : "Its words go when you press Save. Earlier versions keep them."}`}
            </p>
            <div className={editor.actions}>
              <button
                type="submit"
                name="intent"
                value={`remove-confirmed:${row.path}`}
                className={editor.action}
              >
                Yes, remove it
              </button>
              <button
                type="submit"
                name="intent"
                value="keep"
                className={editor.action}
              >
                Keep it
              </button>
            </div>
          </div>
        ) : null}

        <div className={editor.actions}>
          {row.canMoveUp ? (
            <button
              type="submit"
              name="intent"
              value={`up:${row.path}`}
              className={editor.action}
              aria-label={`Move up: ${name}`}
            >
              Move up
            </button>
          ) : null}
          {row.canMoveDown ? (
            <button
              type="submit"
              name="intent"
              value={`down:${row.path}`}
              className={editor.action}
              aria-label={`Move down: ${name}`}
            >
              Move down
            </button>
          ) : null}
          {row.confirming ? null : (
            <button
              type="submit"
              name="intent"
              value={`remove:${row.path}`}
              className={editor.action}
              aria-label={`Remove: ${name}`}
            >
              Remove
            </button>
          )}
        </div>
      </fieldset>
    </li>
  );
}

function SectionsBody({
  view,
  actionHref,
  alert,
}: {
  readonly view: SectionsView;
  readonly actionHref: string;
  readonly alert: Ref<HTMLDivElement> | undefined;
}) {
  const { add } = view;
  const unavailable = add.groups.filter(
    (group) => group.unavailable !== undefined,
  );
  const hints = add.groups.filter(
    (group) => group.unavailable === undefined && group.hint !== undefined,
  );
  return (
    <>
      <input type="hidden" name={view.count.name} value={view.count.value} />
      <section
        id={view.id}
        aria-labelledby="sections-title"
        className={structure.list}
      >
        <h3 id="sections-title">Sections, in order</h3>
        <ErrorText id={view.id} error={view.error} />
        {view.quote ? <QuoteLink href={actionHref} /> : null}
        <ol className={editor.items}>
          {view.rows.map((row) => (
            <Row
              key={row.path}
              row={row}
              actionHref={actionHref}
              alert={row.confirming ? alert : undefined}
            />
          ))}
        </ol>
      </section>

      <fieldset
        className={editor.group}
        {...described(add.id, false, add.error)}
      >
        <legend>Add a section</legend>
        <p className={styles.hint}>
          A new section starts with its headings and texts marked still to fill
          in, and is edited in its page&apos;s part once saved. Nothing is
          written for you.
        </p>
        <div className={styles.field}>
          <label htmlFor={add.id} className={styles.label}>
            Section and layout
          </label>
          <ErrorText id={add.id} error={add.error} />
          <Select
            id={add.id}
            name={add.name}
            defaultValue={add.chosen.section}
            className={styles.input}
            {...(add.error !== undefined && {
              "aria-invalid": true,
              "aria-describedby": `${add.id}-error`,
            })}
          >
            <option value="">Choose…</option>
            {add.groups
              .filter((group) => group.options.length > 0)
              .map((group) => (
                <optgroup key={group.type} label={group.label}>
                  {group.options.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </optgroup>
              ))}
          </Select>
        </div>
        <div className={styles.field}>
          <label htmlFor={add.atId} className={styles.label}>
            Where
          </label>
          <Select
            id={add.atId}
            name={add.atName}
            defaultValue={add.chosen.at}
            className={styles.input}
          >
            {add.at.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </div>
        {hints.length === 0 ? null : (
          <ul className={structure.notes}>
            {hints.map((group) => (
              <li key={group.type}>{`${group.label}: ${group.hint ?? ""}`}</li>
            ))}
          </ul>
        )}
        <button
          type="submit"
          name="intent"
          value="add-section"
          className={editor.action}
        >
          Add this section
        </button>
        {unavailable.length === 0 ? null : (
          <details className={structure.unavailable}>
            <summary>Not offered for this site</summary>
            <ul className={structure.notes}>
              {unavailable.map((group) => (
                <li key={group.type}>
                  {`${group.label}: ${group.unavailable ?? ""}`}
                </li>
              ))}
            </ul>
          </details>
        )}
      </fieldset>
    </>
  );
}

export function StructureForm({
  action,
  initial,
  siteId,
  newestHref,
  postTo,
  actionHref,
  opened,
  handed,
  unloaded,
}: StructureFormProps) {
  const { answer, shown, formAction, pending } = usePartForm({
    action,
    initial,
    postTo,
    handed,
  });
  const alert = useRef<HTMLDivElement>(null);
  const said = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (alert.current === null) said.current?.focus();
    else alert.current.focus();
  }, [answer]);
  if (shown === undefined || !("view" in shown)) {
    const { failure } = answer;
    const saved = isUnkept(answer) ? undefined : answer.saved;
    // A page that couldn't load, with no answer for this form.
    if (isUnkept(answer) && failure === undefined)
      return unloaded?.problem ?? null;
    const lost = (
      <NotKept failure={failure} saved={saved} again={postTo} ref={alert} />
    );
    return unloaded === undefined ? (
      lost
    ) : (
      <LostPage title={unloaded.title}>{lost}</LostPage>
    );
  }
  const state: StructureState = shown;
  const { conflict, failure, errors, elsewhere, saved, status, view } = state;
  const wrong = errors.length + elsewhere.length;
  // The question by the section says it all: asking twice would read it twice.
  const asking =
    view.kind === "sections" && view.rows.some((row) => row.confirming);
  // One alert takes focus: a failure, a conflict, the summary, then a panel.
  const alerted = failure !== undefined || conflict !== undefined || wrong > 0;

  const form = (
    <form action={formAction} className={styles.form} noValidate>
      <input type="hidden" name="site_id" value={siteId} />
      <input type="hidden" name="part" value={state.part} />
      <input type="hidden" name="base_version_id" value={state.base} />
      <OpenedField siteId={siteId} state={state} opened={opened} />
      {/* Enter in a field presses the form's first submit button: make that a
          plain save, never a move, a removal or a colour choice. */}
      <button
        type="submit"
        name="intent"
        value="save"
        className={editor.default}
        tabIndex={-1}
        aria-hidden="true"
      >
        Save
      </button>

      {failure === undefined ? null : (
        <FormFailure failure={failure} ref={alert} />
      )}
      {conflict === undefined ? null : (
        <ConflictPanel
          conflict={conflict}
          newestHref={newestHref}
          pending={pending}
          ref={alert}
        />
      )}
      {conflict !== undefined || wrong === 0 ? null : (
        <ErrorSummary errors={errors} elsewhere={elsewhere} ref={alert} />
      )}
      {status === undefined || asking ? null : (
        <p ref={said} role="status" tabIndex={-1} className={editor.status}>
          {status}
        </p>
      )}

      <Answered by={answer}>
        {view.kind === "look" ? (
          <LookBody view={view} alert={alerted ? undefined : alert} />
        ) : view.kind === "action" ? (
          <ActionBody view={view} />
        ) : (
          <SectionsBody
            view={view}
            actionHref={actionHref}
            alert={alerted ? undefined : alert}
          />
        )}
      </Answered>

      <SaveBar
        label={state.label}
        saved={saved}
        conflict={conflict}
        pending={pending}
        ref={said}
      />
    </form>
  );
  return unloaded === undefined ? (
    form
  ) : (
    <UnloadedPage title={unloaded.title} part={state.label}>
      {form}
    </UnloadedPage>
  );
}
