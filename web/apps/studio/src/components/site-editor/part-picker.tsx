/**
 * The site editor's parts to choose from, drawn twice from one list: as the
 * workspace's left column (`PartLinks`), and folded into a `<details>` above
 * the preview on a narrower window (`PartPicker`). The styles show one and
 * give the other `display: none`, which leaves exactly one of them for the
 * keyboard and for screen readers. Neither has an `id`, so none is repeated.
 *
 * Every part is a plain link: choosing one loads the page, with JavaScript
 * on or off.
 */
import editor from "./site-editor.module.css";

/** A part's link, and whether it is the part the page shows. */
export interface PartLink {
  readonly key: string;
  readonly label: string;
  readonly href: string;
  readonly current: boolean;
}

/** Parts under one heading: the content, or the structure. */
export interface PartGroup {
  readonly title: string;
  readonly links: readonly PartLink[];
}

function Groups({ groups }: { readonly groups: readonly PartGroup[] }) {
  return groups.map((group) => (
    <div key={group.title}>
      <h2>{group.title}</h2>
      <ul>
        {group.links.map((link) => (
          <li key={link.key}>
            <a
              href={link.href}
              aria-current={link.current ? "page" : undefined}
            >
              {link.label}
            </a>
          </li>
        ))}
      </ul>
    </div>
  ));
}

/** The parts as a column, on a window 1200px or wider. */
export function PartLinks({
  groups,
}: {
  readonly groups: readonly PartGroup[];
}) {
  return (
    <div className={[editor.partList, editor.column].join(" ")}>
      <Groups groups={groups} />
    </div>
  );
}

/** The same parts behind a disclosure that names the chosen one, below that. */
export function PartPicker({
  groups,
}: {
  readonly groups: readonly PartGroup[];
}) {
  const current = groups
    .flatMap((group) => group.links)
    .find((link) => link.current);
  return (
    <details className={editor.picker}>
      <summary>{`Part: ${current?.label ?? "none chosen"}`}</summary>
      <div className={editor.partList}>
        <Groups groups={groups} />
      </div>
    </details>
  );
}
