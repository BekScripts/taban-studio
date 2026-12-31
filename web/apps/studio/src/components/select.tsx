"use client";

/**
 * The one dropdown every form in the team app uses.
 *
 * When a server action answers, React resets the form, and each field goes
 * back to its default. React keeps an input's default in step with
 * `defaultValue`, but not a `<select>`'s: that stays the option it was first
 * drawn with. A plain `<select>` therefore shows the old choice after a save
 * or a refusal, and the next Save quietly stores it.
 *
 * So a form wraps its dropdowns in `<Answered by={state}>`, and each `Select`
 * inside is built again for every new answer, from the value that answer
 * holds. Following the value alone isn't enough: the answer can keep the
 * value and replace its option.
 *
 * Only the dropdown is keyed, never the form: a form under a new key loses a
 * refused post's answer.
 */
import { createContext, useContext, useState } from "react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";

/** How many answers the form around a dropdown has had. */
const Answers = createContext(0);

/** Tells the dropdowns inside which of the form's answers they are drawn from. */
export function Answered({
  by,
  children,
}: {
  /** The form's state from `useActionState`: a new object for each answer. */
  readonly by: object;
  readonly children: ReactNode;
}) {
  const [last, setLast] = useState({ by, count: 0 });
  if (last.by !== by) setLast({ by, count: last.count + 1 });
  return <Answers value={last.count}>{children}</Answers>;
}

export interface SelectProps extends Omit<
  ComponentPropsWithoutRef<"select">,
  "defaultValue" | "value" | "multiple"
> {
  /** The value the form's answer holds: saved, or sent and refused. */
  readonly defaultValue: string;
}

/** A dropdown that shows what the form's newest answer holds. */
export function Select({ children, ...rest }: SelectProps) {
  return (
    <select key={useContext(Answers)} {...rest}>
      {children}
    </select>
  );
}
