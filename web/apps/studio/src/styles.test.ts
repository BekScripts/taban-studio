/**
 * The team app's styles hold together: every custom property a stylesheet
 * uses is defined in `globals.css`, so a renamed token can't quietly leave a
 * screen unstyled; every colour is a token; and the seven names from before
 * the redesign stay gone.
 *
 * It sits here, not beside `globals.css`: `routes.test.ts` refuses any file in
 * the app folder that isn't a route.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const SRC = dirname(fileURLToPath(import.meta.url));
const GLOBALS = join(SRC, "app", "globals.css");

/** Every CSS module under a folder, at any depth. */
function modules(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const full = join(folder, entry.name);
    if (entry.isDirectory()) return modules(full);
    return entry.name.endsWith(".module.css") ? [full] : [];
  });
}

/** A stylesheet's text without its comments, which may name old tokens. */
function css(file: string): string {
  return readFileSync(file, "utf8").replaceAll(/\/\*[\s\S]*?\*\//g, "");
}

/** Every custom property a text uses. */
function used(text: string): string[] {
  return [...text.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1] ?? "");
}

/** The custom properties a block defines, each with its value on one line. */
function definitions(text: string): Map<string, string> {
  return new Map(
    [...text.matchAll(/(?<![\w-])(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [
      m[1] ?? "",
      (m[2] ?? "").trim().replaceAll(/\s+/g, " "),
    ]),
  );
}

const MODULES = modules(SRC);
const TEXT = css(GLOBALS);
/** The first `:root`: every token at its phone size, with full motion. */
const ROOT = definitions(TEXT.slice(0, TEXT.indexOf("}")));

/** The colours in docs/explanation/studio-design.md. */
const COLOURS: Readonly<Record<string, string>> = {
  "--canvas": "#f7f5f0",
  "--surface": "#ffffff",
  "--surface-sunken": "#efebe3",
  "--ink": "#1b1f1e",
  "--ink-muted": "#585e5b",
  "--line": "#e1dcd2",
  "--line-control": "#7c817e",
  "--accent": "#0f5e5b",
  "--accent-hover": "#0b4d4a",
  "--accent-pressed": "#083c3a",
  "--accent-subtle": "#e2eeec",
  "--on-accent": "#ffffff",
  "--danger": "#b3261e",
  "--danger-subtle": "#fbeae7",
  "--warning": "#8a5300",
  "--warning-subtle": "#fbf0db",
  "--success": "#1f6b3d",
  "--success-subtle": "#e5f1e8",
  "--focus": "var(--accent)",
};

/** The names from before the redesign. Its own names replaced them. */
const REMOVED = [
  "--page",
  "--text",
  "--muted",
  "--line-strong",
  "--alert",
  "--alert-surface",
  "--surface-hover",
];

describe("the styles", () => {
  it("are found: every CSS module, and the tokens", () => {
    const names = MODULES.map((file) => relative(SRC, file));

    expect(names).toContain(join("components", "button.module.css"));
    expect(names).toContain(
      join("components", "structure", "structure.module.css"),
    );
    expect(ROOT.size).toBeGreaterThan(Object.keys(COLOURS).length);
  });

  it("use only custom properties globals.css defines", () => {
    const missing = [GLOBALS, ...MODULES].flatMap((file) =>
      used(css(file))
        .filter((name) => !ROOT.has(name))
        .map((name) => `${relative(SRC, file)}: ${name}`),
    );

    expect(missing).toEqual([]);
  });

  it("define custom properties only in globals.css", () => {
    const elsewhere = MODULES.filter((file) => definitions(css(file)).size > 0);

    expect(elsewhere.map((file) => relative(SRC, file))).toEqual([]);
  });

  it("have the design's colours", () => {
    const found = Object.keys(COLOURS).map((name) => [name, ROOT.get(name)]);

    expect(Object.fromEntries(found)).toEqual(COLOURS);
  });

  it("neither define nor use the seven names from before the redesign", () => {
    const back = [GLOBALS, ...MODULES].flatMap((file) => {
      const text = css(file);
      const names = new Set([...definitions(text).keys(), ...used(text)]);
      return REMOVED.filter((name) => names.has(name)).map(
        (name) => `${relative(SRC, file)}: ${name}`,
      );
    });

    expect(back).toEqual([]);
  });

  it("have no custom property that leads back to itself", () => {
    const circular = [...ROOT.keys()].filter((name) => {
      const seen = new Set<string>();
      const next = used(ROOT.get(name) ?? "");
      for (let at = next.pop(); at !== undefined; at = next.pop()) {
        if (at === name) return true;
        if (seen.has(at)) continue;
        seen.add(at);
        next.push(...used(ROOT.get(at) ?? ""));
      }
      return false;
    });

    expect(circular).toEqual([]);
  });

  it("name no colour outside globals.css", () => {
    const literal = MODULES.flatMap((file) =>
      [...css(file).matchAll(/#[\da-f]{3,8}\b|\b(?:rgb|hsl)a?\(/gi)].map(
        (found) => `${relative(SRC, file)}: ${found[0]}`,
      ),
    );

    expect(literal).toEqual([]);
  });

  it("turn all motion off for someone who asks for less", () => {
    const from = TEXT.indexOf("@media (prefers-reduced-motion: reduce)");
    const reduced = TEXT.slice(from, TEXT.indexOf("\n}\n", from));

    expect(from).toBeGreaterThan(-1);
    expect(Object.fromEntries(definitions(reduced))).toEqual({
      "--duration-fast": "0ms",
      "--duration-base": "0ms",
    });
    expect(reduced).toContain("transition: none !important;");
  });
});
