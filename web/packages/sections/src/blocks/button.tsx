import type { ReactNode } from "react";

export interface ButtonProps {
  /** Where the link goes. Leave out for a form's submit button. */
  readonly href?: string;
  readonly children: ReactNode;
  /**
   * `primary` follows the theme's button style (solid, outline or pill);
   * `secondary` is always an outline in the primary colour; `inverse` is for
   * a primary-colour background: an `on_primary` fill with primary text, and
   * a focus outline in `on_primary` so it stays visible there.
   */
  readonly variant?: ButtonVariant;
}

export type ButtonVariant = "primary" | "secondary" | "inverse";

const SHARED =
  "inline-flex min-h-tap min-w-tap items-center justify-center rounded-button border px-5 py-2 text-center no-underline";

const VARIANTS: Readonly<Record<ButtonVariant, string>> = {
  primary: `${SHARED} border-button-border bg-button-background text-button-text`,
  secondary: `${SHARED} border-primary bg-transparent text-primary`,
  inverse: `${SHARED} border-on-primary bg-on-primary text-primary focus-visible:outline-on-primary`,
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
}: ButtonProps): ReactNode {
  if (href === undefined) {
    return (
      <button type="submit" className={`${VARIANTS[variant]} cursor-pointer`}>
        {children}
      </button>
    );
  }
  return (
    <a href={href} className={VARIANTS[variant]}>
      {children}
    </a>
  );
}
