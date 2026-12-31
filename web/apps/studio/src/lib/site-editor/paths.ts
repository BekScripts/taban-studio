/**
 * Field paths. A field's name in the form is its location in the site file,
 * written the way the API reports a problem's location:
 * `pages[0].sections[2].items[1].answer`. So an error from the API finds its
 * field by name alone.
 */

/** One step of a path: a property name or a list position. */
export type Segment = string | number;

/** The path of a property inside `parent`. */
export function child(parent: string, key: string): string {
  return parent === "" ? key : `${parent}.${key}`;
}

/** The path of a list's item. */
export function item(parent: string, index: number): string {
  return `${parent}[${String(index)}]`;
}

/** The steps of a path; undefined if it isn't one this module writes. */
export function segments(path: string): Segment[] | undefined {
  if (path === "") return [];
  const steps: Segment[] = [];
  const pattern = /([a-z_][a-z0-9_]*)|\[([0-9]{1,4})\]|(\.)/gy;
  let expectKey = true;
  let last = 0;
  for (
    let match = pattern.exec(path);
    match !== null;
    match = pattern.exec(path)
  ) {
    last = pattern.lastIndex;
    const [, key, index, dot] = match;
    if (key !== undefined) {
      if (!expectKey) return undefined;
      steps.push(key);
      expectKey = false;
    } else if (index !== undefined) {
      if (expectKey) return undefined;
      steps.push(Number(index));
    } else if (dot !== undefined) {
      if (expectKey) return undefined;
      expectKey = true;
    }
  }
  return last === path.length && !expectKey ? steps : undefined;
}

/** The path one step up: the object or list holding this one. */
export function parent(path: string): string {
  const cut = Math.max(path.lastIndexOf("."), path.lastIndexOf("["));
  return cut < 0 ? "" : path.slice(0, cut);
}

/**
 * The HTML id for a path: `pages[0].heading` becomes `f-pages-0--heading`.
 * Keys never hold `-`, so no two paths share an id.
 */
export function fieldId(path: string): string {
  return `f-${path.replaceAll(/\[([0-9]+)\]/g, "-$1").replaceAll(".", "--")}`;
}

/** The name of a control that goes with a field, as in `heading~note`. */
export function companion(path: string, role: string): string {
  return `${path}~${role}`;
}

/** Whether `path` is `ancestor` or inside it. */
export function within(path: string, ancestor: string): boolean {
  return (
    path === ancestor ||
    path.startsWith(`${ancestor}.`) ||
    path.startsWith(`${ancestor}[`)
  );
}
