/**
 * Reading a posted form: every field bounded before it is used, and phone
 * numbers written the way the API takes them. Pure, so the server actions
 * and the tests share it.
 */
import type { ShownFailure } from "./respond.ts";

/** A form's field values, as typed, and its errors, by field name. */
export interface FormState<F extends string> {
  /** What was typed, so a refused form comes back as it was. */
  readonly values: Partial<Record<F, string>>;
  /** What is wrong with each field, in words for the team. */
  readonly errors: Partial<Record<F, string>>;
}

/**
 * The answer to a failed save whose form couldn't be drawn again with what
 * was typed: there is no form in it, only the failure. A page that can't load
 * its own data starts a form from one without a failure.
 */
export interface Unkept {
  readonly kept: false;
  readonly failure?: ShownFailure;
}

/** Whether a form's state has no form in it. */
export function isUnkept(state: object): state is Unkept {
  return "kept" in state;
}

/** A field's text, trimmed, and whether it was longer than allowed. */
export interface Text {
  readonly value: string;
  readonly tooLong: boolean;
}

/**
 * Reads one text field. A missing field or a file reads as empty. Anything
 * over `max` characters is cut to `max` and marked too long, so it is never
 * sent on, and never kept whole in what the form shows back.
 */
export function readText(form: FormData, name: string, max: number): Text {
  const raw = form.get(name);
  const text = typeof raw === "string" ? raw.trim() : "";
  return text.length > max
    ? { value: text.slice(0, max), tooLong: true }
    : { value: text, tooLong: false };
}

/** The separators a phone number may be typed with. */
const PHONE_SEPARATORS = /[\s().-]/g;

/**
 * Writes a phone number the way the API takes it: `+` and digits only.
 *
 * Spaces, dashes, dots and brackets are dropped. Exactly ten digits is a US
 * number and gets `+1`; Taban Digital's clients are US businesses. Anything
 * else must already start with `+`, or the answer is undefined: no other
 * country code is ever guessed.
 */
export function normalisePhone(typed: string): string | undefined {
  const compact = typed.replace(PHONE_SEPARATORS, "");
  if (/^[0-9]{10}$/.test(compact)) return `+1${compact}`;
  if (/^\+[0-9]+$/.test(compact)) return compact;
  return undefined;
}

/** What the API accepts as a phone number (the site file's format). */
export const PHONE_FORMAT = /^\+[1-9][0-9]{6,14}$/;

/** What the API accepts as an email address (the site file's format). */
export const EMAIL_FORMAT = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
