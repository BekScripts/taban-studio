import type { ReactNode } from "react";

import { Icon } from "../blocks/icon.tsx";
import { useRenderState } from "../context.tsx";
import { usePageLink } from "../links.ts";
import { PrimaryAction } from "./primary-action.tsx";

function NavLink({
  slug,
  label,
}: {
  readonly slug: string;
  readonly label: string;
}): ReactNode {
  const { page } = useRenderState();
  const link = usePageLink(slug);
  const current = slug === page.slug;
  return (
    <li>
      <a
        href={link.href}
        target={link.target}
        aria-current={current ? "page" : undefined}
        className={
          current
            ? "inline-flex min-h-tap min-w-tap items-center px-3 text-text underline"
            : "inline-flex min-h-tap min-w-tap items-center px-3 text-text no-underline hover:underline"
        }
      >
        {label}
      </a>
    </li>
  );
}

function NavLinks({ column }: { readonly column: boolean }): ReactNode {
  const { site } = useRenderState();
  return (
    <ul className={column ? "flex flex-col pb-2" : "flex flex-wrap"}>
      {site.pages.map((target) => (
        <NavLink
          key={target.slug}
          slug={target.slug}
          label={target.nav_label}
        />
      ))}
    </ul>
  );
}

/**
 * The top of every page: the business name as a text wordmark in the
 * theme's heading font, the pages in navigation order, and the primary
 * action.
 *
 * - From `md:` up it sticks to the top of the screen, on a solid background
 *   with a border under it, and shows the navigation and the primary action.
 * - On phones it is the wordmark and a menu button on one line, and scrolls
 *   away with the page. The navigation folds into a `<details>` menu, which
 *   opens without JavaScript: its links drop down below the whole header
 *   row, over the page, so the wordmark and the button stay on their line. The primary action is not here on phones: the
 *   action bar at the bottom of the screen holds it. A long business name
 *   wraps onto a second line beside the menu button; it is never cut short.
 */
export function Header(): ReactNode {
  const { site } = useRenderState();
  const home = usePageLink("");
  return (
    <header className="relative z-10 border-b border-border bg-background md:sticky md:top-0">
      <div className="mx-auto flex max-w-content flex-wrap items-center gap-x-3 px-4 py-3">
        <a
          href={home.href}
          target={home.target}
          className="small-heading mr-auto inline-flex min-h-tap min-w-tap flex-1 items-center text-subheading text-text no-underline hover:underline"
        >
          {site.business.name}
        </a>
        <nav aria-label="Main" className="hidden md:block">
          <NavLinks column={false} />
        </nav>
        <div data-header-action="" className="hidden md:block">
          <PrimaryAction />
        </div>
        <details className="md:hidden">
          <summary className="disclosure inline-flex min-h-tap min-w-tap cursor-pointer items-center gap-2 px-3">
            <Icon name="menu" />
            Menu
          </summary>
          <nav
            aria-label="Main menu"
            className="absolute inset-x-0 top-full border-b border-border bg-background px-4 shadow-card"
          >
            <NavLinks column={true} />
          </nav>
        </details>
      </div>
    </header>
  );
}
