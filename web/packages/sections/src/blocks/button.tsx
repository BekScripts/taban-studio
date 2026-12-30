import type { ReactNode } from "react";

import { Icon } from "./icon.tsx";

export interface ButtonProps {
  /** Where the link goes. Leave out for a form's submit button. */
  readonly href?: string;
  readonly children: ReactNode;
  /**
   * `primary` is filled in every theme, square-cornered or a pill as the
   * theme says: use it for the main action. `secondary` is an outline in
   * the primary colour, for a second, lesser action only; `inverse` is for
   * a primary-colour background: an `on_primary` fill with primary text, and
   * a focus outline in `on_primary` so it stays visible there. `scrim` is
   * for a cover photograph's scrim: filled with the scrim's text colour and
   * lettered in the scrim's own, a pair no colour override can change.
   */
  readonly variant?: ButtonVariant;
  /** As wide as its container. */
  readonly full?: boolean;
  /**
   * A link that leaves the site: it opens in a new tab and shows the
   * external-link icon.
   */
  readonly external?: boolean;
  /**
   * The accessible name, when it must say more than the words shown (a
   * person's full name). It must begin with those words.
   */
  readonly label?: string;
  /** Less padding at the sides, for a button in a narrow card. */
  readonly compact?: boolean;
  /**
   * Where a link that stays on the site opens, when it must say: in the
   * team app's preview frame (`usePageLink`, `useQuoteLink`).
   */
  readonly target?: "_top" | "_self" | undefined;
}

export type ButtonVariant = "primary" | "secondary" | "inverse" | "scrim";

const SHARED =
  "lift inline-flex min-h-tap min-w-tap items-center justify-center gap-2 rounded-button border py-2 text-center no-underline";

const VARIANTS: Readonly<Record<ButtonVariant, string>> = {
  primary: `${SHARED} border-button-border bg-button-background text-button-text`,
  secondary: `${SHARED} border-primary bg-transparent text-primary`,
  inverse: `${SHARED} border-on-primary bg-on-primary text-primary focus-visible:outline-on-primary`,
  scrim: `${SHARED} border-on-scrim bg-on-scrim text-scrim-solid focus-visible:outline-on-scrim`,
};

/**
 * A link drawn as a button, from the theme's `--button-*` properties. At
 * least 44px tall and wide, with the focus outline every link has. Without
 * an `href` it is a form's submit button, drawn the same way.
 */
export function Button({
  href,
  children,
  variant = "primary",
  full = false,
  external = false,
  label,
  compact = false,
  target,
}: ButtonProps): ReactNode {
  const padded = `${VARIANTS[variant]} ${compact ? "px-3" : "px-5"}`;
  const classes = full ? `${padded} w-full` : padded;
  if (href === undefined) {
    return (
      <button type="submit" className={`${classes} cursor-pointer`}>
        {children}
      </button>
    );
  }
  return (
    <a
      href={href}
      className={classes}
      target={external ? "_blank" : target}
      rel={external ? "noopener noreferrer" : undefined}
      aria-label={label}
    >
      {children}
      {external ? <Icon name="external-link" /> : null}
    </a>
  );
}
