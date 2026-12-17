import type { ReactNode } from "react";
import type { FaqSection } from "@solise/site-types";

import { Heading, Icon, Paragraphs, Section } from "../blocks/index.ts";

/**
 * Questions and answers, in the site file's order. Each question is a
 * heading one level below the section's; in an answer, a blank line starts
 * a new paragraph.
 *
 * - `accordion`: each item is a `<details>`, closed until the visitor opens
 *   it, with the question in its `<summary>` and a chevron that turns over
 *   while it is open. No script.
 * - `two_column`: every question and answer shown as a card, one column on
 *   phones and two from `md:` up.
 */
export function Faq({ section }: { readonly section: FaqSection }): ReactNode {
  return (
    <Section section={section}>
      <Heading text={section.heading} />
      {section.layout === "accordion" ? (
        <div className="mt-5 border-t border-border md:w-2/3">
          {section.items.map((item, index) => (
            // The list is fixed for a render, so the index is a stable key.
            <details key={index} className="border-b border-border">
              <summary className="disclosure flex min-h-tap min-w-tap cursor-pointer items-center justify-between gap-4 py-3">
                <Heading text={item.question} sub={true} />
                <Icon
                  name="chevron-down"
                  className="disclosure-marker text-subheading text-primary"
                />
              </summary>
              <div className="flex flex-col gap-3 pb-5">
                <Paragraphs value={item.answer} />
              </div>
            </details>
          ))}
        </div>
      ) : (
        <ul className="mt-6 grid gap-6 md:grid-cols-2">
          {section.items.map((item, index) => (
            <li
              key={index}
              className="flex flex-col gap-3 rounded-large border border-border bg-surface p-5 shadow-card"
            >
              <Heading text={item.question} sub={true} />
              <Paragraphs value={item.answer} />
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
