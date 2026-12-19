/**
 * Every protected page and route handler checks membership itself.
 *
 * The proxy is a convenience, not the gate, and Next.js doesn't re-run a
 * layout between pages under it, so a page that doesn't call
 * `requireMember()` would be unguarded if the proxy were ever skipped. This
 * reads the app's source and fails on any page or handler outside the public
 * and session lists that doesn't.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { PUBLIC_PATHS, SESSION_PATHS } from "./lib/routes";

const APP = join(dirname(fileURLToPath(import.meta.url)), "app");

/** Route files Next.js serves, and the special files allowed beside them. */
const ROUTE_FILES = new Set(["page.tsx", "route.ts"]);
const METADATA_FILES = new Set(["robots.ts", "icon.svg"]);
const OTHER_FILES = new Set(["layout.tsx", "not-found.tsx", "globals.css"]);

interface Found {
  readonly path: string;
  readonly file: string;
  readonly kind: "route" | "metadata";
}

function walk(folder: string): Found[] {
  const found: Found[] = [];
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const full = join(folder, entry.name);
    if (entry.isDirectory()) {
      found.push(...walk(full));
      continue;
    }
    const segments = relative(APP, folder)
      .split(sep)
      .filter((segment) => segment !== "" && !/^\(.+\)$/.test(segment));
    const base = `/${segments.join("/")}`;
    if (ROUTE_FILES.has(entry.name)) {
      found.push({ path: base, file: full, kind: "route" });
    } else if (METADATA_FILES.has(entry.name)) {
      const name = entry.name === "robots.ts" ? "robots.txt" : entry.name;
      found.push({
        path: `${base === "/" ? "" : base}/${name}`,
        file: full,
        kind: "metadata",
      });
    } else if (
      !OTHER_FILES.has(entry.name) &&
      !entry.name.endsWith(".module.css")
    ) {
      throw new Error(
        `Unrecognised file in the app folder, add a check for it: ${full}`,
      );
    }
  }
  return found;
}

const FOUND = walk(APP);

describe("the app's routes", () => {
  it("are all recognised", () => {
    expect(FOUND.length).toBeGreaterThan(0);
  });

  it("include every public and session path, so the lists stay true", () => {
    const paths = new Set(FOUND.map((route) => route.path));

    for (const path of [...PUBLIC_PATHS, ...SESSION_PATHS])
      expect(paths).toContain(path);
  });

  it("protect every page and handler outside the lists with requireMember()", () => {
    const unguarded = FOUND.filter(
      (route) =>
        route.kind === "route" &&
        !PUBLIC_PATHS.has(route.path) &&
        !SESSION_PATHS.has(route.path) &&
        !readFileSync(route.file, "utf8").includes("await requireMember()"),
    ).map((route) => relative(APP, route.file));

    expect(unguarded).toEqual([]);
  });

  it("have no loading.tsx, so nothing streams before the membership check", () => {
    expect(FOUND.some((route) => route.file.endsWith("loading.tsx"))).toBe(
      false,
    );
  });
});
