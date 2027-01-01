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
 * The site is the fixture whose forms post the most. Its home page is too big
 * to carry the version it is drawn again from (`lib/post-size.ts`): what was
 * typed there is lost, and the page must say so. The largest posts are
 * reported against what a server action takes.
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
/** What a server action takes (`next.config.ts`). */
const BODY_LIMIT = 256 * 1024;

/** One form, what is typed in it, and where that is stored. */
interface OutageForm {
  readonly what: string;
  readonly path: string;
  /** Fields by name; a radio by its value, a box by true or false. */
  readonly typed: Readonly<Record<string, string | boolean>>;
  /** Whether the form can be saved after: a file has to be chosen again. */
  readonly stored?: () => Promise<readonly unknown[]>;
}

/** The form being checked: a site's page has two with a part open. */
const FORM = `(document.querySelector("#inspector form") ?? document.querySelector("main form"))`;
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

  const file = JSON.parse(await readFile(join(ROOT, FIXTURE), "utf8")) as Json;
  let largest = 0;
  const sizes: string[] = [];
  const unwatch = tab.on("Network.requestWillBeSentExtraInfo", (params) => {
    const headers = (params?.headers ?? {}) as Record<string, string>;
    const length = Object.entries(headers).find(
      ([name]) => name.toLowerCase() === "content-length",
    )?.[1];
    largest = Math.max(largest, Number(length ?? 0));
  });

  await tab.width(1280);
  for (const scripts of [true, false]) {
    const js = `with JavaScript ${scripts ? "on" : "off"}`;
    const client = String(
      (
        await api("/clients", {
          name: `Outage Check ${scripts ? "A" : "B"}`,
          business_kind: "beauty",
          status: "active",
        })
      ).id,
    );
    const site = String(
      (await api(`/clients/${client}/sites`, { name: "First site" })).id,
    );
    await api(`/sites/${site}/versions`, {
      base_version_id: null,
      site_file: file,
    });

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
    const siteFile = async () =>
      (
        (await api(`/sites/${site}`)).current_version as {
          readonly site_file: SiteFile;
        }
      ).site_file;
    const part = (key: string) =>
      `/sites/${site}?${new URLSearchParams({ part: key }).toString()}`;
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
    const size = (what: string) => {
      sizes.push(
        `${what}, JavaScript ${scripts ? "on" : "off"}: ${String(largest)} (${String(Math.round((largest / BODY_LIMIT) * 100))}%)`,
      );
      return largest;
    };
    /** A form too big to be drawn again: what went wrong, or nothing. */
    const lost = async (): Promise<string[]> => {
      const wrong: string[] = [];
      const typed = `Front ${scripts ? "on" : "off"}`;
      await tab.navigate(`${origin}${part("page:")}`);
      wrong.push(...(await fill(tab, { "pages[0].nav_label": typed })));
      largest = 0;
      proxy.use({ answer: { kind: "drop" } });
      if (!(await save(tab, scripts, `${ALERT} !== ""`)))
        wrong.push("no failure was shown");
      if (proxy.forwarded !== 0)
        wrong.push(`${String(proxy.forwarded)} requests reached the API`);
      if (size("the largest page") >= BODY_LIMIT) wrong.push("it was too big");
      const said = await tab.text(ALERT);
      if (!said.includes("what you typed couldn't be kept"))
        wrong.push(`it says "${said}"`);
      if (
        (await tab.evaluate(
          `document.querySelector('[name="pages[0].nav_label"]') === null`,
        )) !== true
      )
        wrong.push("a form was still shown");
      proxy.use();
      await tab.navigate(`${origin}${part("page:")}`);
      await fill(tab, { "pages[0].nav_label": typed });
      await save(
        tab,
        scripts,
        `[...document.querySelectorAll('[role="status"]')].some((one) => one.textContent.includes("Saved as version"))`,
      );
      const kept = (await siteFile()).pages[0]?.nav_label;
      if (kept !== typed) wrong.push(`the API holds ${String(kept)}`);
      return wrong;
    };
    /** Takes one form through an outage: what went wrong, or nothing. */
    const outage = async (form: OutageForm): Promise<string[]> => {
      const { path, typed, stored } = form;
      const wrong: string[] = [];
      await tab.navigate(`${origin}${path}`);
      wrong.push(...(await fill(tab, typed)));
      const before = await tab.list(CONTROLS);

      largest = 0;
      proxy.use({ answer: { kind: "drop" } });
      if (!(await save(tab, scripts, `${ALERT} !== ""`)))
        wrong.push("no failure was shown");
      if (proxy.forwarded !== 0)
        wrong.push(`${String(proxy.forwarded)} requests reached the API`);
      if (form.path === part("business")) size("the Business part");
      if (largest === 0 || largest >= BODY_LIMIT)
        wrong.push(`the post was ${String(largest)} bytes`);
      const after = await tab.list(CONTROLS);
      wrong.push(
        ...before
          .filter((one) => !after.includes(one))
          .map((one) => `lost ${one}`),
        ...after
          .filter((one) => !before.includes(one))
          .map((one) => `new ${one}`),
      );
      if (!scripts) {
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

      proxy.use();
      if (stored !== undefined) {
        const saved = `${ALERT} === "" && (location.pathname !== ${JSON.stringify(path.split("?")[0])} || [...document.querySelectorAll('[role="status"]')].some((one) => one.textContent.includes("Saved as version")))`;
        if (await save(tab, scripts, saved)) {
          const kept = JSON.stringify(await stored());
          const sent = JSON.stringify(Object.values(typed));
          if (kept !== sent) wrong.push(`the API holds ${kept}, not ${sent}`);
        } else {
          wrong.push(`the save after it failed: ${await tab.text(ALERT)}`);
        }
      }
      return wrong;
    };
    const wrong = await within(60, lost()).catch((error: unknown) => [
      error instanceof Error ? error.message : String(error),
    ]);
    proxy.use();
    await tab.scripts(scripts);
    report(
      wrong.length === 0,
      `${js}, a page too big to be kept says so when the API is down at Save, and saves once it is back${wrong.length === 0 ? "" : `: ${wrong.join("; ")}`}`,
    );
    for (const form of forms) {
      const { what, stored } = form;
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
  }
  await tab.scripts(true);
  unwatch();
  report(sizes.length === 4, `posts in bytes: ${sizes.join("; ")}`);
}
