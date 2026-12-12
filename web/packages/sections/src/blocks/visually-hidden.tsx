import type { ReactNode } from "react";

/** Text for screen readers only, such as a label an icon stands in for. */
export function VisuallyHidden({
  children,
}: {
  readonly children: ReactNode;
}): ReactNode {
  return <span className="sr-only">{children}</span>;
}
