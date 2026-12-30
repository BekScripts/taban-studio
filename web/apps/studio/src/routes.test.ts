/**
 * Every protected page and route handler checks membership itself.
 *
 * The proxy is a convenience, not the gate, and Next.js doesn't re-run a
 * layout between pages under it, so a page that doesn't call
 * `requireMember()` would be unguarded if the proxy were ever skipped. This
 * reads the app's source and fails on any page or handler outside the public
 * and session lists that doesn't.
 *
 * Server actions are endpoints too. Each lives in an `actions.ts` beside its
 * page, starts with `"use server"`, and calls `requireMember()` before
 * anything else; none logs anything, so nothing typed into a form can reach a
 * log. `"use server"` anywhere else fails.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { PUBLIC_PATHS, SESSION_PATHS } from "./lib/routes";

const APP = join(dirname(fileURLToPath(import.meta.url)), "app");
const PAGES = join(dirname(fileURLToPath(import.meta.url)), "pages");
/** The Pages Router's one file: the site preview's frame. */
const FRAME_ROUTE = join(
  PAGES,
  "api",
  "sites",
  "[siteId]",
  "frame",
  "[versionId].ts",
);

/** Route files Next.js serves, and the special files allowed beside them. */
const ROUTE_FILES = new Set(["page.tsx", "route.ts"]);
const METADATA_FILES = new Set(["robots.ts", "icon.svg"]);
const OTHER_FILES = new Set(["layout.tsx", "not-found.tsx", "globals.css"]);
const ACTION_FILE = "actions.ts";
const SRC = dirname(APP);

interface Found {
  readonly path: string;
  readonly file: string;
  readonly kind: "route" | "metadata" | "actions";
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
    } else if (entry.name === ACTION_FILE) {
      found.push({ path: base, file: full, kind: "actions" });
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

/** Every source file under `src/`, but the tests. */
function sources(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const full = join(folder, entry.name);
    if (entry.isDirectory()) return sources(full);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
      ? [full]
      : [];
  });
}

/** The exported functions of an actions file, each with its body's text. */
function exportedActions(text: string): { name: string; body: string }[] {
  const starts = [...text.matchAll(/^export async function (\w+)/gm)];
  return starts.map((match, index) => ({
    name: match[1] ?? "",
    body: text.slice(match.index, starts[index + 1]?.index ?? text.length),
  }));
}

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

  it('keep every server action in an actions.ts that starts with "use server"', () => {
    const elsewhere = sources(SRC).filter(
      (file) =>
        !file.endsWith(`${sep}${ACTION_FILE}`) &&
        readFileSync(file, "utf8").includes('"use server"'),
    );
    const unmarked = FOUND.filter(
      (route) =>
        route.kind === "actions" &&
        !readFileSync(route.file, "utf8").startsWith('"use server";'),
    );

    expect(elsewhere.map((file) => relative(SRC, file))).toEqual([]);
    expect(unmarked.map((route) => relative(APP, route.file))).toEqual([]);
  });

  it("check membership first in every server action, and log nothing", () => {
    const files = FOUND.filter((route) => route.kind === "actions");
    const actions = files.flatMap((route) => {
      const text = readFileSync(route.file, "utf8");
      return exportedActions(text).map((action) => ({
        ...action,
        file: relative(APP, route.file),
        exports: (text.match(/^export /gm) ?? []).length,
        all: text,
      }));
    });

    for (const action of actions) {
      const firstAwait = action.body.indexOf("await ");
      expect(
        action.body.slice(firstAwait).startsWith("await requireMember()"),
        `${action.file}: ${action.name} must call requireMember() first`,
      ).toBe(true);
      expect(action.all, `${action.file} must log nothing`).not.toMatch(
        /console\.|structlog|logger/,
      );
      expect(
        action.exports,
        `${action.file} must export only async functions`,
      ).toBe(exportedActions(action.all).length);
    }
    expect(files.length).toBeGreaterThan(0);
  });

  it("have no loading.tsx, so nothing streams before the membership check", () => {
    expect(FOUND.some((route) => route.file.endsWith("loading.tsx"))).toBe(
      false,
    );
  });
});

/** Every file under a folder, at any depth. */
function files(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? files(join(folder, entry.name))
      : [join(folder, entry.name)],
  );
}

describe("the Pages Router", () => {
  it("holds only the preview frame's route: no _app, no _document, no page", () => {
    expect(files(PAGES)).toEqual([FRAME_ROUTE]);
  });

  it("checks membership through the API before anything else", () => {
    const text = readFileSync(FRAME_ROUTE, "utf8");
    const handler = text.slice(text.indexOf("export default async function"));
    const firstAwait = handler.indexOf("await ");

    expect(
      handler
        .slice(firstAwait)
        .startsWith("await requireMemberApi(req.headers)"),
    ).toBe(true);
    // Its headers are set before anything can answer.
    expect(handler.indexOf("applyPreviewHeaders(")).toBeLessThan(
      handler.indexOf("send("),
    );
    expect(text).not.toMatch(/console\.|structlog|logger/);
  });
});
