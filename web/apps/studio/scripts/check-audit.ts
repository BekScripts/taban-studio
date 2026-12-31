/**
 * The accessibility and visual audit of every page state (#86), for
 * `make check-studio-browser`. `audit-states.ts` lists the states; each one
 * is opened, and gets every one of these checks:
 *
 * - **axe**: its default rules, contrast included, and `target-size`, which
 *   axe leaves off, at 375 and 1280px. A contrast axe can't decide is tried
 *   again in a window as tall as the page, where the save bar covers nothing,
 *   and then worked out from the colours. Anything still undecided fails.
 * - **the accessibility tree**, as Chrome gives it to a screen reader: one
 *   main, one bar (none outside the shell), one h1, no heading level skipped,
 *   every landmark, control and frame named, no two buttons with one name, no
 *   id used twice, and every message there once, with its role.
 * - **zoom and reflow**: no sideways scroll at 320, 375, 768, 1024 and
 *   1280px; at 200% zoom nothing cut off or overlapping, and every control
 *   usable; every control at least 24 by 24px, and 44px tall on a phone.
 * - **reduced motion**: nothing moves for longer than 10ms.
 * - **consistent states**: every empty, failed, refused, saved and conflict
 *   message in one wording and one look.
 *
 * A state prints one line, and fails if it can't be reached. What axe finds
 * inside the preview is printed, not failed: it belongs to the client's site.
 */
import { within } from "./studio-tab.ts";
import type { StudioTab } from "./studio-tab.ts";
import {
  CLIPPED,
  EMPTY_LOOK,
  MESSAGES,
  MOTION,
  REFLOW,
  REPEATED_IDS,
  UNUSABLE,
  contrastOf,
  emptyLook,
  small,
} from "./audit-probes.ts";
import type { Drawn } from "./audit-probes.ts";
import { auditStates } from "./audit-states.ts";
import type { Audit, State } from "./audit-states.ts";
import { Watcher, inFrame, previewFrame } from "./check-preview.ts";

export type Report = (ok: boolean, line: string) => void;

const WIDTHS = [320, 375, 768, 1024, 1280];

/** What `axe` answers, cut down to what is read here. */
interface AxeResults {
  readonly violations: readonly {
    readonly id: string;
    readonly at: string[];
  }[];
  readonly incomplete: readonly {
    readonly id: string;
    readonly at: string[];
  }[];
}

const RUN_AXE = `axe.run(document, {
  iframes: false,
  rules: { "target-size": { enabled: true } },
}).then((found) => {
  const brief = (rules) => rules.map(({ id, nodes }) => ({ id, at: nodes.map((node) => node.target.flat().join(" ")) }));
  return { violations: brief(found.violations), incomplete: brief(found.incomplete) };
})`;

const brief = (rules: AxeResults["violations"]): string[] =>
  rules.map(({ id, at }) => `axe ${id}: ${at.slice(0, 3).join(" | ")}`);

/** Lets every fade end: a colour halfway through one is never the page's own. */
const SETTLED = `Promise.all(
  document
    .getAnimations()
    .filter((one) => one.effect?.getComputedTiming().endTime !== Infinity)
    .map((one) => one.finished.catch(() => undefined)),
).then(() => true)`;

async function runAxe(tab: StudioTab): Promise<AxeResults> {
  await tab.evaluate(SETTLED);
  const found = await tab.evaluate(RUN_AXE);
  if (found === undefined) throw new Error("axe did not run");
  return found as AxeResults;
}

/** What axe finds at one width, with every contrast decided. */
async function axe(tab: StudioTab, width: number): Promise<string[]> {
  await tab.size(width);
  const first = await runAxe(tab);
  const wrong = brief(first.violations);
  // The frame's page is run on its own (`insidePreview`).
  const undecided = first.incomplete.filter(({ id }) => id !== "frame-tested");
  const contrast = undecided.filter(({ id }) => id === "color-contrast");
  wrong.push(
    ...brief(undecided.filter(({ id }) => id !== "color-contrast")).map(
      (line) => `undecided: ${line}`,
    ),
  );
  if (contrast.length === 0) return wrong;

  const height = Number(
    await tab.evaluate("document.documentElement.scrollHeight"),
  );
  await tab.size(width, height + 800);
  const tall = await runAxe(tab);
  wrong.push(
    ...brief(tall.violations.filter(({ id }) => id === "color-contrast")),
  );
  const left = tall.incomplete
    .filter(({ id }) => id === "color-contrast")
    .flatMap(({ at }) => at);
  if (left.length > 0) {
    const worked = (await tab.evaluate(contrastOf(left))) as {
      readonly wrong: readonly string[];
      readonly undecided: readonly string[];
    };
    wrong.push(
      ...worked.wrong.map((line) => `contrast: ${line}`),
      ...worked.undecided.map((line) => `undecided: contrast of ${line}`),
    );
  }
  await tab.size(width);
  return wrong;
}

interface AxNode {
  readonly nodeId: string;
  readonly ignored?: boolean;
  readonly role?: { readonly value?: string };
  readonly name?: { readonly value?: string };
  readonly childIds?: readonly string[];
  readonly properties?: readonly {
    readonly name: string;
    readonly value: { readonly value?: unknown };
  }[];
}

/** Roles a screen reader announces by name: one without a name is a riddle. */
const NAMED = new Set([
  "Date",
  "Iframe",
  "InputTime",
  "button",
  "checkbox",
  "combobox",
  "link",
  "navigation",
  "radio",
  "region",
  "searchbox",
  "spinbutton",
  "textbox",
]);

/** The page as a screen reader gets it, at the tab's width. */
async function tree(tab: StudioTab, state: State): Promise<string[]> {
  const answer = await tab.send("Accessibility.getFullAXTree");
  const all = (answer.result as unknown as { nodes: AxNode[] }).nodes;
  const byId = new Map(all.map((node) => [node.nodeId, node]));
  const nodes = all.filter((node) => node.ignored !== true);
  const of = (role: string) => nodes.filter((n) => n.role?.value === role);
  const name = (node: AxNode) => (node.name?.value ?? "").trim();
  const wrong: string[] = [];

  const bars = state.bare === true ? 0 : 1;
  if (of("banner").length !== bars)
    wrong.push(`${String(of("banner").length)} bars, not ${String(bars)}`);
  if (of("main").length !== 1) wrong.push(`${String(of("main").length)} main`);
  for (const node of nodes) {
    const role = node.role?.value ?? "";
    if (NAMED.has(role) && name(node) === "") wrong.push(`a ${role} unnamed`);
  }
  for (const role of ["navigation", "region", "button"]) {
    const names = of(role)
      .map(name)
      // Chrome's own button in every time field.
      .filter((text) => !text.startsWith("Show time picker"));
    for (const twice of new Set(names.filter((n, i) => names.indexOf(n) !== i)))
      wrong.push(`two of ${role} "${twice}"`);
  }

  const levels = of("heading").map((node) => ({
    level: Number(
      node.properties?.find((property) => property.name === "level")?.value
        .value,
    ),
    text: name(node),
  }));
  const tops = levels.filter(({ level }) => level === 1).length;
  if (tops !== 1 || levels[0]?.level !== 1)
    wrong.push(`${String(tops)} h1, first of ${String(levels.length)}`);
  for (const [index, { level, text }] of levels.entries()) {
    const before = levels[index - 1]?.level ?? 1;
    if (level > before + 1)
      wrong.push(`h${String(before)} to h${String(level)} at "${text}"`);
  }

  /** The words under a node, in order. */
  const words = (node: AxNode): string =>
    node.role?.value === "StaticText"
      ? name(node)
      : (node.childIds ?? [])
          .map((id) => byId.get(id))
          .map((child) => (child === undefined ? "" : words(child)))
          .filter((text) => text !== "")
          .join(" ");
  for (const { role, words: expected } of state.says ?? []) {
    const said = of(role).filter((node) =>
      expected.test(
        // One sentence can be several texts, split before its full stop.
        words(node)
          .replace(/\s+/g, " ")
          .replace(/ (?=[.,?!])/g, ""),
      ),
    );
    if (said.length !== 1)
      wrong.push(
        `a screen reader finds ${String(said.length)} of ${role} ${String(expected)}`,
      );
  }
  return wrong;
}

/** Every message there, once, in the one look of its kind; and no other. */
async function messages(tab: StudioTab, state: State): Promise<string[]> {
  const drawn = (await tab.evaluate(MESSAGES)) as readonly Drawn[];
  const wrong: string[] = [];
  const left = [...drawn];
  for (const { role, look, words } of state.says ?? []) {
    const index = left.findIndex(
      (message) => message.role === role && words.test(message.text),
    );
    const [found] = index === -1 ? [] : left.splice(index, 1);
    if (found === undefined) wrong.push(`no ${role} says ${String(words)}`);
    else if (found.look !== look)
      wrong.push(`the ${role} isn't drawn as ${look}: ${found.look}`);
  }
  wrong.push(
    ...left.map(
      ({ role, text }) => `another message, ${role}: "${text.slice(0, 80)}"`,
    ),
  );
  if (state.empty !== undefined) {
    const look = await tab.text(emptyLook(state.empty));
    if (look !== EMPTY_LOOK) wrong.push(`"${state.empty}": ${look}`);
  }
  if (state.title !== undefined) {
    const title = await tab.text("document.title");
    if (title !== `${state.title} · Taban Studio`) wrong.push(`title ${title}`);
  }
  if (
    state.never !== undefined &&
    (await tab.text("document.body.innerText")).includes(state.never)
  )
    wrong.push(`still says "${state.never}"`);
  return wrong;
}

/** Sizes, sideways scroll and 200% zoom. */
async function zoom(tab: StudioTab): Promise<string[]> {
  const wrong: string[] = [];
  const at = (where: string, lines: readonly string[]): void => {
    wrong.push(...lines.map((line) => `at ${where}: ${line}`));
  };
  for (const width of WIDTHS) {
    await tab.size(width);
    at(`${String(width)}px`, await tab.list(REFLOW));
    at(`${String(width)}px`, await tab.list(small(width < 768 ? 44 : 24)));
  }
  await tab.size(640, 400, 2);
  for (const probe of [REFLOW, CLIPPED, UNUSABLE])
    at("200% zoom", await tab.list(probe));
  await tab.size(1280);
  return wrong;
}

async function motion(tab: StudioTab): Promise<string[]> {
  await tab.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  const wrong = await tab.list(MOTION);
  await tab.send("Emulation.setEmulatedMedia", { features: [] });
  return wrong;
}

/** What axe finds inside the preview, as one line to print. */
async function insidePreview(
  tab: StudioTab,
  watcher: Watcher,
  source: string,
): Promise<string | undefined> {
  const frame = await previewFrame(tab, watcher);
  if (frame === undefined) return undefined;
  await inFrame(tab, frame, source);
  const found = await inFrame(tab, frame, RUN_AXE);
  if (found === undefined) return undefined;
  const { violations, incomplete } = found as AxeResults;
  return `violations: ${brief(violations).join("; ") || "none"}; undecided: ${brief(incomplete).join("; ") || "none"}`;
}

/** Runs every check on every state, printing a line for each state. */
export async function checkAudit(
  audit: Audit,
  axeSource: string,
  report: Report,
): Promise<void> {
  const { tab, proxy, origin } = audit;
  const watcher = new Watcher(tab, origin);
  await watcher.start();
  await tab.send("Accessibility.enable");
  /** Opens one state and runs every check on it: what is wrong with it. */
  const look = async (state: State): Promise<string[]> => {
    await tab.size(1280);
    await tab.scripts(state.plain !== true);
    await state.open();
    if (!(await tab.until(state.there))) return ["couldn't be reached"];
    const wrong: string[] = [];
    await tab.scripts(true);
    await tab.evaluate(axeSource);
    for (const width of [1280, 375]) {
      wrong.push(...(await axe(tab, width)));
      wrong.push(...(await tree(tab, state)));
    }
    wrong.push(...(await tab.list(REPEATED_IDS)));
    wrong.push(...(await messages(tab, state)));
    wrong.push(...(await zoom(tab)));
    wrong.push(...(await motion(tab)));
    if ((await tab.evaluate(state.there)) !== true)
      wrong.push("didn't last until it was checked");
    if (state.preview === true) {
      const inside = await insidePreview(tab, watcher, axeSource);
      if (inside === undefined) wrong.push("axe didn't run in the preview");
      else console.log(`     inside the preview, not failed: ${inside}`);
    }
    await state.done?.();
    return wrong;
  };
  for (const state of auditStates(audit)) {
    const wrong = await within(90, look(state)).catch((error: unknown) => [
      error instanceof Error ? error.message : String(error),
    ]);
    proxy.use();
    await tab.scripts(true);
    const once = [...new Set(wrong)];
    report(
      once.length === 0,
      `audit, ${state.name}${once.length === 0 ? "" : `: ${once.join("; ")}`}`,
    );
  }
}
