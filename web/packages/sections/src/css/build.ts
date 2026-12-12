/**
 * Builds a page's CSS from the classes its markup uses.
 *
 * This is the only module that calls Tailwind (`@tailwindcss/node`), so the
 * CSS tool can be replaced here without touching a component (ADR 0010).
 */
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { compile, optimize } from "@tailwindcss/node";

// Paths, not URL objects: under a DOM test environment the global URL is the
// DOM's own class, which node:url does not accept.
const BASE = dirname(fileURLToPath(import.meta.url));
const STYLESHEET = join(BASE, "styles.css");

let stylesheet: Promise<string> | undefined;

/** Every class name in rendered markup, each once, in first-seen order. */
export function classNamesIn(markup: string): string[] {
  const names = new Set<string>();
  for (const [, value = ""] of markup.matchAll(/\sclass="([^"]*)"/g)) {
    for (const name of value.split(/\s+/)) {
      if (name) names.add(name);
    }
  }
  return [...names];
}

/**
 * The CSS for exactly these class names: Tailwind's preflight, the base
 * styles, and one rule per recognised class. A class outside the theme tokens
 * produces nothing.
 *
 * Each call compiles afresh, because a Tailwind compiler keeps every class it
 * has seen, and one page's CSS must not carry another page's classes. The
 * output is optimised (nesting flattened) and minified. The optimiser writes
 * preflight's `transparent` as `#0000`; it is put back, so the CSS holds no
 * hex colour at all.
 *
 * @param classNames - The classes a page uses, as `classNamesIn` returns.
 * @returns The stylesheet, ready to inline in a `<style>` element.
 */
export async function buildCss(classNames: readonly string[]): Promise<string> {
  stylesheet ??= readFile(STYLESHEET, "utf8");
  const compiler = await compile(await stylesheet, {
    base: BASE,
    onDependency: () => undefined,
  });
  const css = optimize(compiler.build([...classNames]), { minify: true }).code;
  return css.replaceAll(/#0000(?![0-9a-f])/gi, "transparent");
}
