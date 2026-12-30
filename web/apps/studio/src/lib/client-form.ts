/**
 * The new-client form: its fields, reading them from a post, and turning the
 * API's field errors into the form's. Pure; the action in
 * `app/(team)/clients/new/actions.ts` uses it.
 */
import type { BusinessKind, FieldError, NewClientIn } from "@taban/services";

import type { FormState } from "./forms.ts";
import {
  EMAIL_FORMAT,
  PHONE_FORMAT,
  normalisePhone,
  readText,
} from "./forms.ts";
import { BUSINESS_KINDS } from "./labels.ts";
import type { ShownFailure } from "./respond.ts";

export type ClientField =
  | "name"
  | "business_kind"
  | "contact_name"
  | "email"
  | "phone"
  | "notes"
  | "status";

/** The form's fields, in the order the error summary lists them. */
export const CLIENT_FIELDS: readonly ClientField[] = [
  "name",
  "business_kind",
  "contact_name",
  "email",
  "phone",
  "notes",
  "status",
];

/** The longest each field may be, as the API allows. */
const LIMITS: Readonly<Record<ClientField, number>> = {
  name: 200,
  business_kind: 40,
  contact_name: 200,
  email: 254,
  phone: 40,
  notes: 10_000,
  status: 10,
};

/** What the form shows after a refused post. */
export interface ClientFormState extends FormState<ClientField> {
  /** A failure that is not about a field: the API unreachable, say. */
  readonly failure?: ShownFailure | undefined;
}

export const EMPTY_CLIENT_FORM: ClientFormState = { values: {}, errors: {} };

const MESSAGES: Readonly<Record<ClientField, string>> = {
  name: "Enter the business's name, up to 200 characters.",
  business_kind: "Choose what kind of business it is.",
  contact_name: "Keep the contact's name to 200 characters.",
  email: "Enter an email address, like name@example.com.",
  phone:
    "Enter a US number with its area code, like 555 555 0123, or a number starting with + and its country code.",
  notes: "Keep the notes to 10,000 characters.",
  status: "Choose lead or active.",
};

/** What a post reads as: a client to send, or the fields at fault. */
export type ReadClient =
  | {
      readonly ok: true;
      readonly client: NewClientIn;
      readonly values: ClientFormState["values"];
    }
  | { readonly ok: false; readonly state: ClientFormState };

/** Reads the new-client form, checking what can be checked before the API. */
export function readClientForm(form: FormData): ReadClient {
  const values: Partial<Record<ClientField, string>> = {};
  const errors: Partial<Record<ClientField, string>> = {};
  for (const field of CLIENT_FIELDS) {
    const text = readText(form, field, LIMITS[field]);
    values[field] = text.value;
    if (text.tooLong) errors[field] = MESSAGES[field];
  }
  const kind = BUSINESS_KINDS.has(values.business_kind as BusinessKind)
    ? (values.business_kind as BusinessKind)
    : undefined;
  if (values.name === "") errors.name = MESSAGES.name;
  if (kind === undefined) errors.business_kind = MESSAGES.business_kind;
  const status = values.status === "active" ? "active" : "lead";
  if (values.status !== "lead" && values.status !== "active") {
    errors.status = MESSAGES.status;
  }
  const email = values.email ?? "";
  if (email !== "" && !EMAIL_FORMAT.test(email)) errors.email = MESSAGES.email;
  const typedPhone = values.phone ?? "";
  const phone = typedPhone === "" ? undefined : normalisePhone(typedPhone);
  if (typedPhone !== "" && (phone === undefined || !PHONE_FORMAT.test(phone))) {
    errors.phone = MESSAGES.phone;
  }
  if (Object.keys(errors).length > 0 || kind === undefined) {
    return { ok: false, state: { values, errors } };
  }
  const optional = (value: string | undefined): string | null =>
    value === undefined || value === "" ? null : value;
  return {
    ok: true,
    values: { ...values, phone: phone ?? "" },
    client: {
      name: values.name ?? "",
      business_kind: kind,
      contact_name: optional(values.contact_name),
      email: optional(email),
      phone: phone ?? null,
      notes: optional(values.notes),
      status,
    },
  };
}

/**
 * Turns the API's `request.invalid` field errors into the form's, each with
 * the form's own message. A location the form has no field for is left out;
 * the caller shows a general failure if nothing is left.
 */
export function clientErrorsFrom(
  errors: readonly FieldError[],
): ClientFormState["errors"] {
  const found: Partial<Record<ClientField, string>> = {};
  for (const error of errors) {
    const field = CLIENT_FIELDS.find(
      (name) => error.location === `body.${name}`,
    );
    if (field !== undefined) found[field] = MESSAGES[field];
  }
  return found;
}
