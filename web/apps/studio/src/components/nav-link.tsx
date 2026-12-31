"use client";

/**
 * A link in the main navigation that says when it is where you are: `page` on
 * its own address, `true` on a page inside one of its sections.
 *
 * It reads the path itself because Next.js doesn't re-run a layout when
 * someone moves between the pages under it. The server renders it too, so it
 * is right with JavaScript off. It fetches nothing.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";

export function NavLink({
  href,
  sections,
  className,
  children,
}: {
  readonly href: string;
  /** The paths whose pages belong to this link, each ending in `/`. */
  readonly sections: readonly string[];
  readonly className?: string | undefined;
  readonly children: string;
}) {
  const path = usePathname();
  const current =
    path === href
      ? "page"
      : sections.some((section) => path?.startsWith(section))
        ? "true"
        : undefined;
  return (
    <Link href={href} className={className} aria-current={current}>
      {children}
    </Link>
  );
}
