import type { ReactNode } from "react";

import { Icon } from "../blocks/icon.tsx";
import { useRenderState } from "../context.tsx";
import { pageHref } from "../format.ts";
import { PrimaryAction } from "./primary-action.tsx";

function NavLinks({ column }: { readonly column: boolean }): ReactNode {
  const { site, page } = useRenderState();
  return (
    <ul className={column ? "flex flex-col pb-2" : "flex flex-wrap"}>
      {site.pages.map((target) => {
        const current = target.slug === page.slug;
        return (
          <li key={target.slug}>
            <a
              href={pageHref(target.slug)}
              aria-current={current ? "page" : undefined}
              className={
                current
                  ? "inline-flex min-h-tap min-w-tap items-center px-3 text-text underline"
                  : "inline-flex min-h-tap min-w-tap items-center px-3 text-text no-underline hover:underline"
              }
            >
              {target.nav_label}
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The top of every page: the business name as a text wordmark, the pages in
 * navigation order, and the primary action. On phones the navigation folds
 * into a `<details>` menu, which opens without JavaScript; the primary action
 * stays outside it, always one tap away.
 */
export function Header(): ReactNode {
  const { site } = useRenderState();
  return (
    <header className="border-b border-border">
      <div className="mx-auto flex max-w-content flex-wrap items-center gap-3 px-4 py-3">
        <a
          href={pageHref("")}
          className="mr-auto inline-flex min-h-tap min-w-tap items-center font-heading text-subheading text-text no-underline hover:underline"
        >
          {site.business.name}
        </a>
        <nav aria-label="Main" className="hidden md:block">
          <NavLinks column={false} />
        </nav>
        <PrimaryAction />
        <details className="open:basis-full md:hidden">
          <summary className="disclosure inline-flex min-h-tap min-w-tap cursor-pointer items-center gap-2 px-3">
            <Icon name="menu" />
            Menu
          </summary>
          <nav aria-label="Main menu">
            <NavLinks column={true} />
          </nav>
        </details>
      </div>
    </header>
  );
}
