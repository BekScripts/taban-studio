import type { ReactNode } from "react";

import { Fill } from "../fill.tsx";
import type { Fillable } from "../placeholders.ts";

export interface TextProps {
  /** Text from the site file. A placeholder shows as a badge in preview. */
  readonly value: Fillable<string>;
  /** `lead` is larger; `muted` is smaller and in the muted text colour. */
  readonly tone?: "body" | "lead" | "muted";
  readonly as?: "p" | "span";
}

const TONES = {
  body: "text-body",
  lead: "text-lead",
  muted: "text-small text-muted-text",
} as const;

/** A run of site file text, escaped, or a placeholder badge. */
export function Text({
  value,
  tone = "body",
  as: Tag = "p",
}: TextProps): ReactNode {
  return (
    <Tag className={Tag === "p" ? `max-w-text ${TONES[tone]}` : TONES[tone]}>
      <Fill value={value}>{(text) => text}</Fill>
    </Tag>
  );
}
