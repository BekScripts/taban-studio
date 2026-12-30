/**
 * Links to the site's own pages and within a page. On a published site they
 * are plain paths; inside the team app's preview frame (`RenderContext.frame`)
 * a page link goes to the preview of that page in the top window, and a link
 * within the page says it stays in the frame, since the frame's document
 * opens every other link in a new window, which its sandbox refuses.
 */
import { useRenderState } from "./context.tsx";
import { pageHref, quoteHref, quoteSection } from "./format.ts";

/** An `<a>`'s `href`, and its `target` when it needs one. */
export interface LinkProps {
  readonly href: string;
  readonly target?: "_top" | "_self" | undefined;
}

/** A link to the site's page with this slug: `""` for the home page. */
export function usePageLink(slug: string): LinkProps {
  const { context } = useRenderState();
  return context.frame === undefined
    ? { href: pageHref(slug) }
    : { href: context.frame.pageHref(slug), target: "_top" };
}

/**
 * The `target` of a link to `#<id>` on the page being rendered: `_self` in
 * the preview frame, none on a published site.
 */
export function useInPageTarget(): "_self" | undefined {
  const { context } = useRenderState();
  return context.frame === undefined ? undefined : "_self";
}

/**
 * Where the quote button goes: the first visible quote form on the site, on
 * this page or another, or `#quote` when the site has none. From another
 * page in the preview it opens that page, without the form's anchor, which
 * would belong to the team app's page.
 */
export function useQuoteLink(): LinkProps {
  const { site, page, context } = useRenderState();
  const href = quoteHref(site, page);
  const inPage = useInPageTarget();
  if (context.frame === undefined) return { href };
  const form = quoteSection(site);
  return form === null || form.slug === page.slug
    ? { href, target: inPage }
    : { href: context.frame.pageHref(form.slug), target: "_top" };
}
