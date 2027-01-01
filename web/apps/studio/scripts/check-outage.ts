/**
 * What a form keeps when the API is down at Save, for
 * `make check-studio-browser` (`check-browser.ts` calls `checkOutage`).
 *
 * Every form that saves through a server action, with JavaScript on and off:
 * fields are filled, the API is taken down (`api-proxy.ts`), and Save is
 * pressed. Every control must then hold what it held before, nothing may have
 * reached the API, and once it is back one press of Save must store what was
 * typed (#114). With JavaScript off the page is drawn again without its data,
 * so that page is also measured at 320px and given to axe.
 *
 * The sites are the two fixtures whose forms post the most: the longest home
 * page, whose form takes the most to draw, and the longest price list, which
 * has the most fields. Their posts are reported against what a server action
 * takes, and the first may not hold what its form is drawn from
 * (`lib/answer.ts`). The post after an answer with JavaScript off does, packed
 * (`lib/pack.ts`), so a second failed save is measured too, and the same with
 * the page's script only arriving after the first.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { ApiProxy } from "./api-proxy.ts";
import { within } from "./studio-tab.ts";
import type { StudioTab } from "./studio-tab.ts";
import { ROOT } from "./test-stack.ts";
import type { Stack } from "./test-stack.ts";

type Report = (ok: boolean, line: string) => void;
type Json = Record<string, unknown>;

const FIXTURE = "fixtures/sites/lumenpetal-nail-studio/site.json";
/** The fixture with the most fields on one page. */
const PRICES = "fixtures/sites/quillfeather-kitchen/site.json";
/** What a server action takes (`next.config.ts`). */
const BODY_LIMIT = 256 * 1024;
/** The most any fixture's form may post. */
const POST_LIMIT = BODY_LIMIT / 4;

/** One form, what is typed in it, and where that is stored. */
interface OutageForm {
  readonly what: string;
  readonly path: string;
  /** Fields by name; a radio by its value, a box by true or false. */
  readonly typed: Readonly<Record<string, string | boolean>>;
  /** Whether the form can be saved after: a file has to be chosen again. */
  readonly stored?: () => Promise<readonly unknown[]>;
  /** Whether its post is one of the largest, to be reported. */
  readonly measured?: boolean;
}

/** The form being checked: a site's page has two with a part open. */
const FORM = `(document.querySelector("#inspector form") ?? document.querySelector("main form"))`;
/** Whether React has the form: the page's script has started. */
const STARTED = `Object.keys(${FORM}).some((name) => name.startsWith("__react"))`;
const ALERT = `(document.querySelector('main [role="alert"]')?.textContent.trim() ?? "")`;

/** Every control of the form, by name, with what it holds. */
const CONTROLS = `[...(${FORM}?.elements ?? [])]
  .filter((one) => one.name && one.type !== "submit" && !one.name.startsWith("$ACTION") && !/^(opened|held)_version$/.test(one.name))
  .map((one) => one.name + "=" + (one.type === "radio" || one.type === "checkbox"
    ? one.value + ":" + one.checked : one.value))
  .sort()`;

async function fill(
  tab: StudioTab,
  fields: OutageForm["typed"],
): Promise<readonly string[]> {
  return tab.list(`(() => {
    const wrong = [];
    for (const [name, value] of Object.entries(${JSON.stringify(fields)})) {
      const all = [...${FORM}.elements].filter((one) => one.name === name);
      const control = all.find((one) => one.type !== "radio" || one.value === value);
      if (control === undefined) { wrong.push("no " + name); continue; }
      if (typeof value === "boolean" || control.type === "radio") {
        if (control.checked !== (value !== false)) control.click();
      } else {
        control.value = value;
        if (control.value !== value) wrong.push(name + " can't be " + value);
      }
    }
    return wrong;
  })()`);
}

/** Presses the form's own Save, and waits for the page to answer. */
async function save(
  tab: StudioTab,
  scripts: boolean,
  expected: string,
): Promise<boolean> {
  const loaded = scripts ? undefined : tab.nextLoad();
  await tab.evaluate(
    `(${FORM}.querySelector('button[value="save"]') ?? ${FORM}.querySelector("button[type=submit]")).click()`,
  );
  await loaded;
  return tab.until(expected);
}

export async function checkOutage(options: {
  readonly tab: StudioTab;
  readonly stack: Stack;
  readonly proxy: ApiProxy;
  readonly origin: string;
  readonly token: string;
  readonly report: Report;
  readonly axe: () => Promise<readonly string[]>;
}): Promise<void> {
  const { tab, stack, proxy, origin, token, report, axe } = options;

  const api = async (path: string, body?: unknown): Promise<Json> => {
    const response = await fetch(`${stack.base_url}/v1${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok)
      throw new Error(`${path} answered ${String(response.status)}`);
    return (await response.json()) as Json;
  };

  const fixture = async (path: string) =>
    JSON.parse(await readFile(join(ROOT, path), "utf8")) as Json;
  const [file, prices] = [await fixture(FIXTURE), await fixture(PRICES)];
  let largest = 0;
  let posted: string | undefined;
  const sizes: string[] = [];
  const unwatch = tab.on("Network.requestWillBeSentExtraInfo", (params) => {
    const headers = (params?.headers ?? {}) as Record<string, string>;
    const length = Object.entries(headers).find(
      ([name]) => name.toLowerCase() === "content-length",
    )?.[1];
    largest = Math.max(largest, Number(length ?? 0));
  });
  const unfollow = tab.on("Network.requestWillBeSent", (params) => {
    const { request, requestId } = (params ?? {}) as {
      readonly request?: { readonly method?: string };
      readonly requestId?: string;
    };
    if (request?.method === "POST") posted = requestId;
  });
  /** What the last post held that only the form's drawing has: nothing. */
  const drawingPosted = async (): Promise<string[]> => {
    if (posted === undefined) return ["no post was seen"];
    const reply = (await tab.send("Network.getRequestPostData", {
      requestId: posted,
    })) as { readonly result?: { readonly postData?: string } };
    const body = reply.result?.postData ?? "";
    if (!body.includes("base_version_id")) return ["the post couldn't be read"];
    return ["tree", "view", "options", "hint", "errors", "jump"]
      .filter((name) => body.includes(`"${name}"`))
      .map((name) => `the post held the drawing's ${name}`);
  };

  await tab.width(1280);
  for (const mode of ["on", "off", "late"] as const) {
    const scripts = mode === "on";
    const js =
      mode === "late"
        ? "with JavaScript arriving after the first answer"
        : `with JavaScript ${mode}`;
    const client = String(
      (
        await api("/clients", {
          name: `Outage Check ${mode}`,
          business_kind: "beauty",
          status: "active",
        })
      ).id,
    );
    const siteWith = async (name: string, site_file: Json) => {
      const { id } = await api(`/clients/${client}/sites`, { name });
      const versions = `/sites/${String(id)}/versions`;
      await api(versions, { base_version_id: null, site_file });
      return String(id);
    };
    const site = await siteWith("First site", file);
    const menu = await siteWith("Menu site", prices);

    interface SiteFile {
      readonly business: { readonly kind: string; readonly trade: string };
      readonly theme: { readonly motion: string; readonly palette?: string };
      readonly primary_action: string;
      readonly pages: readonly {
        readonly nav_label: string;
        readonly sections: readonly {
          readonly heading?: string;
          readonly hidden?: boolean;
          readonly layout: string;
        }[];
      }[];
    }
    const siteFile = async (id = site) =>
      (
        (await api(`/sites/${id}`)).current_version as {
          readonly site_file: SiteFile;
        }
      ).site_file;
    const newest = async (path: string) => {
      const { pathname } = new URL(path, origin);
      return (await api(pathname)).current_version as {
        readonly id: string;
        readonly number: number;
      };
    };
    /** What shows that the page's form isn't the one of this version. */
    const notOpenedFrom = async (
      version: { readonly id: string; readonly number: number },
      typed: OutageForm["typed"],
    ) =>
      tab.list(`(() => {
        const wrong = [];
        const form = ${FORM};
        const base = form.elements.namedItem("base_version_id").value;
        if (base !== ${JSON.stringify(version.id)}) wrong.push("the form is on " + base);
        const head = document.querySelector("#site-title").parentElement.innerText;
        if (!head.includes("Version ${String(version.number)}, saved ")) wrong.push("the page says " + head);
        for (const [name, value] of Object.entries(${JSON.stringify(typed)}))
          if (new FormData(form).get(name) !== (value === true ? "on" : value)) wrong.push("the new form doesn't hold " + name);
        return wrong;
      })()`);
    const part = (key: string, id = site) =>
      `/sites/${id}?${new URLSearchParams({ part: key }).toString()}`;
    const landed = () => tab.text("location.pathname");

    const forms: readonly OutageForm[] = [
      {
        what: "a new client",
        path: "/clients/new",
        typed: {
          name: "Larkmoor Outage",
          business_kind: "food",
          status: "active",
          contact_name: "Rowan Fictional",
          notes: "First line\nSecond line",
        },
        stored: async () => {
          const kept = await api(await landed());
          return [
            kept.name,
            kept.business_kind,
            kept.status,
            kept.contact_name,
            String(kept.notes).replaceAll("\r\n", "\n"),
          ];
        },
      },
      {
        what: "a new site",
        path: `/clients/${client}`,
        typed: { name: "Second site" },
        stored: async () => [(await api(await landed())).name],
      },
      {
        what: "the intake",
        path: `/clients/${client}/intake/edit`,
        typed: {
          "business.kind": "food",
          "business.serves": "both",
          "contact.booking_url.none": true,
          notes: "Closed in August",
        },
        stored: async () => {
          const { current } = (await api(`/clients/${client}/intake`)) as {
            current: {
              intake: {
                business?: Record<string, { value?: unknown }>;
                contact?: Record<string, { status?: unknown }>;
                notes?: unknown;
              };
            } | null;
          };
          const intake = current?.intake;
          return [
            intake?.business?.kind?.value,
            intake?.business?.serves?.value,
            JSON.stringify(intake?.contact?.booking_url).includes(
              "not_applicable",
            ),
            JSON.stringify(intake?.notes).includes("Closed in August")
              ? "Closed in August"
              : intake?.notes,
          ];
        },
      },
      {
        what: "a site's business",
        path: part("business"),
        typed: { "business.kind": "food", "business.trade": "typed trade" },
        stored: async () => {
          const { business } = await siteFile();
          return [business.kind, business.trade];
        },
        measured: true,
      },
      {
        what: "the longest home page",
        path: part("page:"),
        typed: { "pages[0].nav_label": `Front ${mode}` },
        stored: async () => [(await siteFile()).pages[0]?.nav_label],
        measured: true,
      },
      {
        what: "the longest price list",
        path: part("page:menu", menu),
        typed: { "pages[1].nav_label": `Menu ${mode}` },
        stored: async () => [(await siteFile(menu)).pages[1]?.nav_label],
        measured: true,
      },
      {
        what: "a page's words",
        path: part("page:visit"),
        typed: {
          "pages[2].nav_label": "Find us",
          "pages[2].sections[2].heading": "A typed heading",
        },
        stored: async () => {
          const [, , page] = (await siteFile()).pages;
          return [page?.nav_label, page?.sections[2]?.heading];
        },
      },
      {
        what: "the look",
        path: part("look"),
        typed: { "theme.motion": "none" },
        stored: async () => [(await siteFile()).theme.motion],
      },
      {
        what: "the main button",
        path: part("action"),
        typed: { primary_action: "call" },
        stored: async () => [(await siteFile()).primary_action],
      },
      {
        what: "a page's sections",
        path: part("sections:"),
        typed: {
          "pages[0].sections[4].hidden": true,
          "pages[0].sections[6].layout": "masonry",
        },
        stored: async () => {
          const [page] = (await siteFile()).pages;
          return [page?.sections[4]?.hidden, page?.sections[6]?.layout];
        },
      },
      {
        what: "a version's note",
        path: `/sites/${site}`,
        typed: { note: "A typed note" },
      },
    ];

    await tab.scripts(scripts);
    const size = (what: string, post: string) => {
      sizes.push(
        `${what}, JavaScript ${mode}, ${post}: ${String(largest)} (${String(Math.round((largest / BODY_LIMIT) * 100))}%)`,
      );
    };
    /** Takes one form through an outage: what went wrong, or nothing. */
    const outage = async (form: OutageForm): Promise<string[]> => {
      const { path, typed, stored } = form;
      const wrong: string[] = [];
      const isPart = path.includes("part=");
      await tab.navigate(`${origin}${path}`);
      wrong.push(...(await fill(tab, typed)));
      const before = await tab.list(CONTROLS);
      const changed = async (when: string) => {
        const after = await tab.list(CONTROLS);
        return [
          ...before
            .filter((one) => !after.includes(one))
            .map((one) => `lost ${one}${when}`),
          ...after
            .filter((one) => !before.includes(one))
            .map((one) => `new ${one}${when}`),
        ];
      };
      // This page stays without its script; the answer's page gets one.
      if (mode === "late") await tab.scripts(true);

      largest = 0;
      proxy.use({ answer: { kind: "drop" } });
      if (!(await save(tab, scripts, `${ALERT} !== ""`)))
        wrong.push("no failure was shown");
      if (proxy.forwarded !== 0)
        wrong.push(`${String(proxy.forwarded)} requests reached the API`);
      if (form.measured === true) size(form.what, "first save");
      if (largest === 0 || largest > POST_LIMIT)
        wrong.push(`the post was ${String(largest)} bytes`);
      if (isPart) wrong.push(...(await drawingPosted()));
      wrong.push(...(await changed("")));
      if (mode === "off") {
        await tab.width(320);
        const wide = await tab.evaluate(
          "document.documentElement.scrollWidth > document.documentElement.clientWidth",
        );
        if (wide !== false) wrong.push("the page scrolls sideways at 320px");
        await tab.width(1280);
        // axe waits on timers, which never fire while scripts are off. The
        // page stays as it loaded: turning them on runs none of its own.
        await tab.scripts(true);
        wrong.push(...(await axe()).map((one) => `axe: ${one}`));
        await tab.scripts(false);
      }

      // Once more while it is still down, from the page the answer drew.
      const scripted = mode !== "off";
      if (isPart) {
        if (scripted && !(await tab.until(STARTED)))
          wrong.push("the page's script never started");
        wrong.push(...(await changed(" once its script started")));
        largest = 0;
        await tab.evaluate("document.activeElement?.blur()");
        const again = `document.activeElement?.getAttribute("role") === "alert"`;
        if (!(await save(tab, scripted, again)))
          wrong.push("the second failure wasn't shown");
        if (form.measured === true) size(form.what, "second save");
        // At most half of what an action takes: the rest is for typing.
        if (largest === 0 || largest > (scripts ? POST_LIMIT : BODY_LIMIT / 2))
          wrong.push(`the second post was ${String(largest)} bytes`);
        wrong.push(...(await changed(" after a second failure")));
      }

      proxy.use();
      if (stored !== undefined) {
        const number = mode === "late" ? (await newest(path)).number : 0;
        // A page drawn in an outage holds only the form. With the API back, a
        // script's save puts the whole page in its place, at the new version.
        const redrawn = `${ALERT} === "" && document.querySelector("#inspector form") !== null`;
        const shown = `${ALERT} === "" && (location.pathname !== ${JSON.stringify(path.split("?")[0])} || [...document.querySelectorAll('[role="status"]')].some((one) => one.textContent.includes("Saved as version")))`;
        if (await save(tab, scripted, mode === "late" ? redrawn : shown)) {
          const kept = JSON.stringify(await stored());
          const sent = JSON.stringify(Object.values(typed));
          if (kept !== sent) wrong.push(`the API holds ${kept}, not ${sent}`);
          if (mode === "late") {
            const now = await newest(path);
            if (now.number !== number + 1)
              wrong.push(
                `version ${String(now.number)} came after ${String(number)}`,
              );
            wrong.push(...(await notOpenedFrom(now, typed)));
          }
        } else {
          wrong.push(`the save after it failed: ${await tab.text(ALERT)}`);
        }
      }
      return wrong;
    };
    for (const form of forms) {
      const { what, stored } = form;
      // Only a site's forms have an answer that comes in two ways.
      if (mode === "late" && !form.path.includes("part=")) continue;
      const wrong = await within(60, outage(form)).catch((error: unknown) => [
        error instanceof Error ? error.message : String(error),
      ]);
      proxy.use();
      await tab.scripts(scripts);
      report(
        wrong.length === 0,
        `${js}, ${what} stays as typed when the API is down at Save${stored === undefined ? "" : ", and one Save stores it once the API is back"}${wrong.length === 0 ? "" : `: ${wrong.join("; ")}`}`,
      );
    }
    if (mode === "late") {
      // The first answer can be a save that worked: its page still says so.
      const path = part("business");
      const typed = { "business.trade": "Saved before the script" };
      await tab.navigate(`${origin}${path}`);
      const wrong = [...(await fill(tab, typed))];
      const { number } = await newest(path);
      await tab.scripts(true);
      const says = `[...document.querySelectorAll('[role="status"]')].some((one) => one.textContent.includes("Saved as version ${String(number + 1)}"))`;
      if (!(await save(tab, false, says))) wrong.push("it never said so");
      if (!(await tab.until(STARTED)))
        wrong.push("the page's script never started");
      if (!(await tab.until(says))) wrong.push("it no longer says so");
      wrong.push(...(await notOpenedFrom(await newest(path), typed)));
      report(
        wrong.length === 0,
        `a save that worked still says so once the page's script arrives${wrong.length === 0 ? "" : `: ${wrong.join("; ")}`}`,
      );
    }
  }
  await tab.scripts(true);
  unwatch();
  unfollow();
  report(sizes.length === 18, `posts in bytes: ${sizes.join("; ")}`);
}
