/**
 * No module of the team app keeps anything of a request (#140).
 *
 * One server process answers everyone, so a variable of a module is shared by
 * everyone's requests. What one person typed must never be in one. This reads
 * the app's own source and fails on anything at the top of a module that could
 * hold it: a variable that can change, a collection that starts empty or is
 * changed later, or a write to `globalThis`.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

/** The two that may, and why: neither holds anything of a request. */
const ALLOWED: ReadonlyMap<string, string> = new Map([
  ["settings.ts: current", "the server's settings, the same for every request"],
  ["lib/render-preview.ts: inlined", "the font files, read from disk once"],
]);

/** Methods that change what they are called on. */
const CHANGES =
  /^(set|add|delete|clear|push|pop|shift|unshift|splice|sort|reverse|fill|copyWithin|append)$/;
/** Always there to be filled, and never listed by anything. */
const STORES = /^(WeakMap|WeakSet|WeakRef|AsyncLocalStorage)$/;

/** The name an expression starts from: `a` in `a.b[0].c`. */
function rootOf(node: ts.Expression): string | undefined {
  let at = node;
  while (
    ts.isPropertyAccessExpression(at) ||
    ts.isElementAccessExpression(at) ||
    ts.isNonNullExpression(at) ||
    ts.isParenthesizedExpression(at) ||
    ts.isAsExpression(at)
  )
    at = at.expression;
  return ts.isIdentifier(at) ? at.text : undefined;
}

/**
 * Whether a value is there to be filled: an empty collection, or an object
 * with a `Map` or the like in it. A plain empty list inside a fixed object is
 * the blank start of a form, and is found below if anything changes it.
 */
function startsEmpty(value: ts.Expression, inside = false): boolean {
  if (ts.isAsExpression(value) || ts.isSatisfiesExpression(value))
    return startsEmpty(value.expression, inside);
  if (ts.isArrayLiteralExpression(value))
    return value.elements.length === 0 && !inside;
  if (ts.isObjectLiteralExpression(value))
    return (
      (value.properties.length === 0 && !inside) ||
      value.properties.some(
        (one) =>
          ts.isPropertyAssignment(one) && startsEmpty(one.initializer, true),
      )
    );
  if (!ts.isNewExpression(value) || !ts.isIdentifier(value.expression))
    return false;
  const kind = value.expression.text;
  return (
    STORES.test(kind) ||
    (/^(Map|Set)$/.test(kind) && (value.arguments ?? []).length === 0)
  );
}

/** What in a module could keep something from one request to the next. */
function keptBy(text: string, name = "a.tsx"): string[] {
  const file = ts.createSourceFile(
    name,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const found = new Set<string>();
  const own = new Set<string>();
  /** Everything run when the module is loaded: not what is in a function. */
  const loaded = (node: ts.Node): void => {
    // Another module's value is as shared as one of this module's.
    if (ts.isImportClause(node) || ts.isImportSpecifier(node))
      if (node.name !== undefined) own.add(node.name.text);
    if (ts.isVariableDeclarationList(node)) {
      const fixed = (node.flags & ts.NodeFlags.Const) !== 0;
      for (const { name, initializer } of node.declarations) {
        const label = name.getText(file);
        own.add(label);
        if (!fixed) found.add(label);
        if (initializer !== undefined && startsEmpty(initializer))
          found.add(label);
      }
    }
    if (
      ts.isPropertyDeclaration(node) &&
      node.modifiers?.some(
        ({ kind }) => kind === ts.SyntaxKind.StaticKeyword,
      ) === true &&
      !node.modifiers.some(({ kind }) => kind === ts.SyntaxKind.ReadonlyKeyword)
    )
      found.add(node.name.getText(file));
    if (ts.isFunctionLike(node)) {
      // A function called where it is written runs when the module is loaded.
      let at: ts.Node = node.parent;
      while (ts.isParenthesizedExpression(at)) at = at.parent;
      if (!ts.isCallExpression(at) || at.arguments.some((one) => one === node))
        return;
    }
    ts.forEachChild(node, loaded);
  };
  loaded(file);

  /** `hidden`: names a function around here has of its own. */
  const changed = (node: ts.Node, hidden: ReadonlySet<string>): void => {
    let inside = hidden;
    if (ts.isFunctionLike(node)) {
      const names = new Set(hidden);
      const collect = (one: ts.Node): void => {
        if (ts.isVariableDeclaration(one) || ts.isParameter(one))
          for (const name of one.name.getText(file).match(/[\w$]+/g) ?? [])
            names.add(name);
        ts.forEachChild(one, collect);
      };
      ts.forEachChild(node, collect);
      inside = names;
    }
    const target =
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
        ? node.left
        : ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)
          ? /\+\+|--/.test(node.getText(file))
            ? node.operand
            : undefined
          : ts.isDeleteExpression(node)
            ? node.expression
            : ts.isCallExpression(node) &&
                ts.isPropertyAccessExpression(node.expression) &&
                CHANGES.test(node.expression.name.text)
              ? node.expression.expression
              : undefined;
    const root = target === undefined ? undefined : rootOf(target);
    if (root === "globalThis" || root === "global") found.add(root);
    if (root !== undefined && own.has(root) && !inside.has(root))
      found.add(root);
    ts.forEachChild(node, (one) => {
      changed(one, inside);
    });
  };
  changed(file, new Set());
  return [...found].sort();
}

const SOURCE = import.meta.dirname;
const FILES = readdirSync(SOURCE, { recursive: true, encoding: "utf8" })
  .filter(
    (path) => /\.tsx?$/.test(path) && !/(test|testing|\.d)\.tsx?$/.test(path),
  )
  .sort();

describe("the modules of the team app", () => {
  it("keep nothing between requests but the two named here", () => {
    const kept = FILES.flatMap((path) =>
      keptBy(readFileSync(join(SOURCE, path), "utf8"), path).map(
        (name) => `${relative(SOURCE, join(SOURCE, path))}: ${name}`,
      ),
    );

    expect(FILES.length).toBeGreaterThan(80);
    expect(kept.sort()).toEqual([...ALLOWED.keys()].sort());
  });

  it.each([
    ["a variable that can change", "let last: string | undefined;"],
    ["an exported one", "export let last = '';"],
    ["a weak map", "const last = new WeakMap<object, string>();"],
    ["storage that follows a request", "const last = new AsyncLocalStorage();"],
    ["an empty map", "const last = new Map<string, string>();"],
    ["an empty list", "const last: string[] = [];"],
    ["an empty object", "const last = {} as Record<string, string>;"],
    ["an empty map in an object", "const last = { by: new Map() };"],
    [
      "a filled list that is added to",
      "const last = ['a']; export function f(x: string) { last.push(x); }",
    ],
    [
      "a field that is written",
      "const last = { text: '' }; export const f = (x: string) => { last.text = x; };",
    ],
    [
      "a variable in a function called at once",
      "const f = (() => { let last = ''; return (x: string) => (last = x); })();",
    ],
    [
      "another module's value that is written",
      "import { EMPTY } from './a.ts'; export const f = (x: string) => { EMPTY.values.last = x; };",
    ],
    [
      "a list in a fixed object that is added to",
      "const A = { list: [] as string[] }; export const f = (x: string) => A.list.push(x);",
    ],
    ["a static field", "class A { static last = ''; }"],
    [
      "a write to globalThis",
      "function f(x: string) { (globalThis as any).last = x; }",
    ],
  ])("would be caught with %s", (_, text) => {
    expect(keptBy(text).length).toBeGreaterThan(0);
  });

  it.each([
    ["a fixed value", "const A = 5; const B = { a: 1 }; const C = ['a'];"],
    ["a form's blank start", "export const A = { errors: [], values: {} };"],
    ["a table read from", "const A = new Map([['a', 1]]); A.get('a');"],
    [
      "a function's own variables",
      "export function f() { let a = 1; const b: string[] = []; b.push('x'); a += 1; return [a, b]; }",
    ],
    [
      "a name a function has of its own",
      "const A = ['a']; export function f(A: string[]) { A.push('b'); }",
    ],
  ])("is fine with %s", (_, text) => {
    expect(keptBy(text)).toEqual([]);
  });
});
