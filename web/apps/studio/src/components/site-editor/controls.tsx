/**
 * Draws the content editor's form from its description (`lib/site-editor/
 * tree.ts`). Plain components with no state: the client form around them
 * posts to a server action, so they work with JavaScript off, and every
 * field is uncontrolled, starting from the value the server sent.
 *
 * One column, labels above fields, 44px targets, as every team form.
 */
import type { ReactNode } from "react";

import type {
  CheckboxControl,
  Control,
  FillableControl,
  GroupControl,
  ListControl,
  SelectControl,
  TextControl,
} from "../../lib/site-editor/tree.ts";
import styles from "../form.module.css";
import { Select } from "../select.tsx";

import editor from "./site-editor.module.css";

/** The ids a field's description is read from: its hint and its error. */
function describedBy(
  id: string,
  hint: string | undefined,
  error: string | undefined,
): { readonly "aria-describedby"?: string; readonly "aria-invalid"?: true } {
  const ids = [
    hint === undefined ? undefined : `${id}-hint`,
    error === undefined ? undefined : `${id}-error`,
  ].filter((part) => part !== undefined);
  return {
    ...(ids.length > 0 && { "aria-describedby": ids.join(" ") }),
    ...(error !== undefined && { "aria-invalid": true }),
  };
}

function Hint({
  id,
  hint,
}: {
  readonly id: string;
  readonly hint: string | undefined;
}) {
  return hint === undefined ? null : (
    <p id={`${id}-hint`} className={styles.hint}>
      {hint}
    </p>
  );
}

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

const INPUT_MODES = {
  text: undefined,
  email: "email",
  tel: "tel",
  url: "url",
  time: undefined,
  number: "numeric",
} as const;

function TextField({ control }: { readonly control: TextControl }) {
  const { id, hint, error } = control;
  const shared = {
    id,
    name: control.name,
    className: styles.input,
    defaultValue: control.value,
    maxLength: control.maxLength,
    autoComplete: "off",
    ...describedBy(id, hint, error),
  };
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {control.label}
      </label>
      <Hint id={id} hint={hint} />
      <ErrorText id={id} error={error} />
      {control.lines === 1 ? (
        <input
          {...shared}
          type={control.input === "number" ? "text" : control.input}
          inputMode={INPUT_MODES[control.input]}
        />
      ) : (
        <textarea {...shared} rows={control.lines} />
      )}
    </div>
  );
}

function SelectField({ control }: { readonly control: SelectControl }) {
  const { id, hint, error } = control;
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {control.label}
      </label>
      <Hint id={id} hint={hint} />
      <ErrorText id={id} error={error} />
      <Select
        id={id}
        name={control.name}
        className={styles.input}
        defaultValue={control.value}
        {...describedBy(id, hint, error)}
      >
        {control.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
      {control.chosen === undefined ? null : (
        <p className={styles.hint}>{`Its alt text: ${control.chosen}`}</p>
      )}
    </div>
  );
}

function CheckboxField({ control }: { readonly control: CheckboxControl }) {
  const { id, hint, error } = control;
  return (
    <div className={styles.field}>
      <Hint id={id} hint={hint} />
      <ErrorText id={id} error={error} />
      <input
        type="hidden"
        name={control.shown.name}
        value={control.shown.value}
      />
      <label className={styles.choice}>
        <input
          id={id}
          type="checkbox"
          name={control.name}
          defaultChecked={control.checked}
          {...describedBy(id, hint, error)}
        />
        {control.label}
      </label>
    </div>
  );
}

function Group({ control }: { readonly control: GroupControl }) {
  const { id, hint, error } = control;
  return (
    <fieldset
      id={id}
      className={editor.group}
      {...describedBy(id, hint, error)}
    >
      <legend>
        {control.legend}
        {control.tag === undefined ? null : (
          <span className={editor.tag}>{control.tag}</span>
        )}
      </legend>
      <Hint id={id} hint={hint} />
      <ErrorText id={id} error={error} />
      {control.children.map((inner) => (
        <Field key={inner.path} control={inner} />
      ))}
    </fieldset>
  );
}

function Fillable({ control }: { readonly control: FillableControl }) {
  const { waiting, mark } = control;
  if (waiting !== null) {
    return (
      <fieldset id={control.id} className={editor.waiting}>
        <legend>
          {control.label}
          <span className={editor.badge}>Still to fill in</span>
        </legend>
        <div className={styles.field}>
          <label htmlFor={waiting.id} className={styles.label}>
            What is still needed, and from whom
          </label>
          <ErrorText id={waiting.id} error={waiting.error} />
          <input
            id={waiting.id}
            name={waiting.name}
            className={styles.input}
            defaultValue={waiting.note}
            maxLength={200}
            autoComplete="off"
            {...describedBy(waiting.id, undefined, waiting.error)}
          />
        </div>
        <Field control={control.inner} />
      </fieldset>
    );
  }
  return (
    <div id={control.id} className={editor.fillable}>
      <Field control={control.inner} />
      {mark === null ? null : (
        <details className={editor.mark}>
          <summary>Mark as still to fill in</summary>
          <label className={styles.choice}>
            <input id={mark.id} type="checkbox" name={mark.name} />
            Mark it as still to fill in. This removes what is written above.
          </label>
          <div className={styles.field}>
            <label htmlFor={mark.noteId} className={styles.label}>
              What is still needed, and from whom
            </label>
            <input
              id={mark.noteId}
              name={mark.noteName}
              className={styles.input}
              maxLength={200}
              autoComplete="off"
            />
          </div>
        </details>
      )}
    </div>
  );
}

function List({ control }: { readonly control: ListControl }) {
  const { id, hint, error } = control;
  return (
    <fieldset
      id={id}
      className={editor.group}
      {...describedBy(id, hint, error)}
    >
      <legend>{control.legend}</legend>
      <Hint id={id} hint={hint} />
      <ErrorText id={id} error={error} />
      {control.count === null ? null : (
        <input
          type="hidden"
          name={control.count.name}
          value={control.count.value}
        />
      )}
      {control.items.length === 0 ? (
        <p className={styles.hint}>None yet.</p>
      ) : (
        <ol className={editor.items}>
          {control.items.map((entry) => (
            <li key={entry.path} id={entry.id} className={editor.item}>
              {entry.from === null ? null : (
                <input
                  type="hidden"
                  name={entry.from.name}
                  value={entry.from.value}
                />
              )}
              <Field control={entry.control} />
              {entry.actions.length === 0 ? null : (
                <div className={editor.actions}>
                  {entry.actions.map((action) => (
                    <button
                      key={action.intent}
                      type="submit"
                      name="intent"
                      value={action.intent}
                      className={editor.action}
                      aria-label={action.label}
                    >
                      {action.intent.startsWith("up:")
                        ? "Move up"
                        : action.intent.startsWith("down:")
                          ? "Move down"
                          : "Remove"}
                    </button>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      {control.add === null ? null : (
        <button
          type="submit"
          name="intent"
          value={control.add.intent}
          className={editor.action}
        >
          {control.add.label}
        </button>
      )}
    </fieldset>
  );
}

/** One control of the editor's form, of any kind. */
export function Field({ control }: { readonly control: Control }): ReactNode {
  switch (control.kind) {
    case "text":
      return <TextField control={control} />;
    case "select":
      return <SelectField control={control} />;
    case "checkbox":
      return <CheckboxField control={control} />;
    case "group":
      return <Group control={control} />;
    case "fillable":
      return <Fillable control={control} />;
    case "list":
      return <List control={control} />;
    case "readonly":
      return (
        <div id={control.id} className={editor.kept}>
          <p className={styles.label}>{control.label}</p>
          <p className={editor.value}>{control.value}</p>
          <ErrorText id={control.id} error={control.error} />
        </div>
      );
    case "note":
      return (
        <div id={control.id} className={styles.field}>
          <p className={styles.label}>{control.label}</p>
          <p className={styles.hint}>{control.text}</p>
          <ErrorText id={control.id} error={control.error} />
        </div>
      );
  }
}
