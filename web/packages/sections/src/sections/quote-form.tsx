import type { ReactNode } from "react";
import type { QuoteFormSection } from "@solise/site-types";

import { Button, Heading, Section, Text } from "../blocks/index.ts";

/**
 * The colour of a field's border. A field is told apart from the page by
 * its border alone, so the border needs 3:1 against the background; the
 * theme's `border` colour is fainter than that in some themes, and
 * `muted_text` is checked at 4.5:1. A test holds this in every theme.
 */
export const FIELD_BORDER = "muted_text";

const CONTROL =
  "min-h-tap min-w-tap w-full rounded-small border border-muted-text bg-background px-3 py-2 text-text";

interface FieldProps {
  /** The field's id: unique on the page. */
  readonly id: string;
  /** The name the field is submitted under. Task 4.5 reads these. */
  readonly name: string;
  readonly label: string;
  readonly required: boolean;
  /** An input's type and autocomplete; leave out for the message textarea. */
  readonly input?: {
    readonly type: "text" | "tel" | "email";
    readonly autoComplete: "name" | "tel" | "email";
  };
}

/**
 * A labelled field. Whether it is required is said in words beside the
 * label, and enforced by the browser's own validation.
 */
function Field({ id, name, label, required, input }: FieldProps): ReactNode {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id}>
        {label}{" "}
        <span className="text-small text-muted-text">
          ({required ? "required" : "optional"})
        </span>
      </label>
      {input === undefined ? (
        <textarea
          id={id}
          name={name}
          required={required}
          rows={5}
          className={CONTROL}
        />
      ) : (
        <input
          id={id}
          name={name}
          type={input.type}
          autoComplete={input.autoComplete}
          required={required}
          className={CONTROL}
        />
      )}
    </div>
  );
}

/**
 * The form's markup. It posts nowhere yet: task 4.5 finds it by
 * `data-solise-form="quote"` and wires the submission, reading the fields by
 * name (`name`, `phone`, `email`, `message`). `referral_code` is a honeypot:
 * people never see or reach it, so a submission that fills it is a bot's.
 */
function Form({ id }: { readonly id: string }): ReactNode {
  return (
    <form
      method="post"
      data-solise-form="quote"
      className="flex flex-col gap-4"
    >
      <Field
        id={`${id}-name`}
        name="name"
        label="Name"
        required={true}
        input={{ type: "text", autoComplete: "name" }}
      />
      <Field
        id={`${id}-phone`}
        name="phone"
        label="Phone"
        required={true}
        input={{ type: "tel", autoComplete: "tel" }}
      />
      <Field
        id={`${id}-email`}
        name="email"
        label="Email"
        required={false}
        input={{ type: "email", autoComplete: "email" }}
      />
      <Field
        id={`${id}-message`}
        name="message"
        label="What do you need help with?"
        required={true}
      />
      <div aria-hidden="true" hidden={true}>
        <label htmlFor={`${id}-referral-code`}>Leave this field empty</label>
        <input
          id={`${id}-referral-code`}
          name="referral_code"
          type="text"
          tabIndex={-1}
          autoComplete="off"
        />
      </div>
      <div>
        <Button>Send request</Button>
      </div>
    </form>
  );
}

/**
 * Ask for a quote: a heading, an optional intro, and the form.
 *
 * - `split`: the heading and intro beside the form from `md:` up; on
 *   phones, above it.
 * - `centered`: one centred column, two thirds of the content width from
 *   `md:` and half from `lg:`.
 */
export function QuoteForm({
  section,
}: {
  readonly section: QuoteFormSection;
}): ReactNode {
  const text = (
    <div className="flex flex-col gap-3">
      <Heading text={section.heading} />
      {section.intro == null ? null : (
        <Text value={section.intro} tone="lead" />
      )}
    </div>
  );
  return (
    <Section section={section}>
      {section.layout === "split" ? (
        <div className="grid gap-6 md:grid-cols-2">
          {text}
          <Form id={section.id} />
        </div>
      ) : (
        <div className="mx-auto flex flex-col gap-6 md:w-2/3 lg:w-1/2">
          {text}
          <Form id={section.id} />
        </div>
      )}
    </Section>
  );
}
