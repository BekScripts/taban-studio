/**
 * Every page of the team app in every state it can be in, for the
 * accessibility audit in `make check-studio-browser` (#86). `check-audit.ts`
 * opens them in this order and gives each one every check.
 *
 * A state is opened the way a person meets it: by its address, its form, a
 * second save from another device, or an API that is down, slow or failing
 * (`api-proxy.ts`). One that can't be reached fails the run. Add a new page,
 * or a new state of one, here.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import type { Answer, ApiProxy } from "./api-proxy.ts";
import type { Drawn } from "./audit-probes.ts";
import type { StudioTab } from "./studio-tab.ts";
import { ROOT } from "./test-stack.ts";
import type { FakeAccount, Stack } from "./test-stack.ts";

/** A message a state must show, once. */
export interface Message {
  readonly role: Drawn["role"];
  /** `plain` is a line with no panel, or one for screen readers only. */
  readonly look: "danger" | "warning" | "notice" | "saved" | "plain";
  readonly words: RegExp;
}

export interface State {
  readonly name: string;
  /** Opens the state, from wherever the last one left the tab. */
  readonly open: () => Promise<void>;
  /** A page expression, true once the state is on the page. */
  readonly there: string;
  /** Every message on the page, and no other. */
  readonly says?: readonly Message[];
  /** How the line that says there is nothing yet starts. */
  readonly empty?: string;
  /** The page's own title, before "· Taban Studio". */
  readonly title?: string;
  /** A sentence the page must not show in this state. */
  readonly never?: string;
  /** Outside the team shell: no bar at the top. */
  readonly bare?: true;
  /** Opened with JavaScript off. */
  readonly plain?: true;
  /** Shows the preview: what axe finds inside it is printed. */
  readonly preview?: true;
  /** Lasts only while the API's answer is held: `done` lets it go. */
  readonly done?: () => Promise<void>;
}

/** What the states and the keyboard walks open pages with. */
export interface Audit {
  readonly tab: StudioTab;
  readonly stack: Stack;
  readonly proxy: ApiProxy;
  readonly origin: string;
  /** Calls the test API itself, as another device signed in as the member. */
  readonly api: <T>(path: string, body?: unknown) => Promise<T>;
  /** Calls a switch of the fake Supabase Auth. */
  readonly fake: (path: string, body: unknown) => Promise<void>;
}

interface Id {
  readonly id: string;
}
export type SiteFile = Record<string, unknown>;
export interface SiteNow {
  readonly current_version: {
    readonly id: string;
    readonly number: number;
    readonly site_file: SiteFile;
  } | null;
}
interface IntakeNow {
  readonly current: {
    readonly id: string;
    readonly intake: Record<string, unknown>;
  } | null;
}

// --- the messages, in one wording and one look each ---------------------------

/** Every form: a save that worked. */
export const SAVED = /^Saved as version \d+\. \S.*\.$/;
/** Every form that can meet someone else's save. */
export const CONFLICT = /^Someone else saved this (intake|site)\b/;
/** Every form whose save couldn't be made. */
export const FAILED =
  /^The Taban Studio API isn't reachable\. .* Nothing was saved; what you typed is still below\.$/;

const danger = (words: RegExp): Message => ({
  role: "alert",
  look: "danger",
  words,
});
const notice = (words: RegExp): Message => ({
  role: "status",
  look: "notice",
  words,
});
const quiet = (words: RegExp): Message => ({
  role: "status",
  look: "plain",
  words,
});
const saved: Message = { role: "status", look: "saved", words: SAVED };
const conflict: Message = { role: "alert", look: "warning", words: CONFLICT };
const failed = danger(FAILED);
const saving = quiet(/^Saving…$/);
const adding = quiet(/^Adding…$/);

// --- ways to open a state -------------------------------------------------------

/** The visible Save button of a form with a save bar. */
export const SAVE = 'main form button[value="save"]:not([tabindex])';
/** The site page's file form, folded under the parts. */
const FILE_FORM = "main details:has(#site-file)";
const ALERT = `document.activeElement?.getAttribute("role") === "alert"`;
/** The longest name the API takes, with nowhere to break. */
const LONG = "W".repeat(200);
const UNKNOWN = "00000000-0000-4000-8000-000000000000";

export async function fixture(slug: string): Promise<SiteFile> {
  return JSON.parse(
    await readFile(join(ROOT, "fixtures/sites", slug, "site.json"), "utf8"),
  ) as SiteFile;
}

/** Sets fields of the page's forms by name, as typed. */
export async function fill(
  tab: StudioTab,
  fields: Readonly<Record<string, string>>,
): Promise<void> {
  await tab.evaluate(`(() => {
    for (const [name, value] of Object.entries(${JSON.stringify(fields)})) {
      for (const control of document.querySelectorAll('main form [name="' + name + '"]')) {
        if (control.type === "checkbox") control.checked = value === "on";
        else if (control.type === "radio") control.checked = control.value === value;
        else control.value = value;
      }
    }
  })()`);
}

/** Signs in at the login page, as nobody yet, and waits for the page after it. */
export async function signIn(
  { tab, origin }: Audit,
  user: FakeAccount,
  password = user.password,
): Promise<void> {
  await tab.send("Network.clearBrowserCookies");
  await tab.navigate(`${origin}/login`);
  await fill(tab, { email: user.email, password });
  const loaded = tab.nextLoad();
  await tab.evaluate(`document.querySelector("main form button").click()`);
  await loaded;
}

/** Saves a site's newest version again through the API, as someone else would. */
export async function saveSiteElsewhere(
  { api }: Audit,
  siteId: string,
): Promise<void> {
  const { current_version: now } = await api<SiteNow>(`/sites/${siteId}`);
  await api(`/sites/${siteId}/versions`, {
    base_version_id: now?.id ?? null,
    site_file: now?.site_file,
  });
}

/** The same for an intake, with another note. */
export async function saveIntakeElsewhere(
  { api }: Audit,
  clientId: string,
): Promise<void> {
  const { current } = await api<IntakeNow>(`/clients/${clientId}/intake`);
  await api(`/clients/${clientId}/intake/versions`, {
    base_version_id: current?.id ?? null,
    intake: { ...current?.intake, notes: "Saved on another device." },
  });
}

/** Every fact a complete intake needs, all fictional. */
const COMPLETE: Readonly<Record<string, string>> = {
  "business.trade": "lawn care",
  "business.serves": "on_site",
  "business.address.none": "on",
  "business.service_areas": "Springfield\nChatham",
  "contact.phone": "555 555 0199",
  "contact.lead_email": "leads@clovermint.example",
  "contact.booking_url.none": "on",
  "services.0.name": "Mowing",
  "services.0.price": "from $45",
  ...Object.fromEntries(
    ["mon", "tue", "wed", "thu", "fri"].flatMap((day) => [
      [`hours.${day}.opens`, "08:00"],
      [`hours.${day}.closes`, "17:00"],
    ]),
  ),
  "hours.sat.closed": "on",
  "hours.sun.closed": "on",
  "presence.website.none": "on",
  package: "business_site",
};

/** Every state, in the order they are opened: later ones use what earlier ones made. */
export function auditStates(audit: Audit): State[] {
  const { tab, stack, proxy, origin, api, fake } = audit;
  const made = { none: "", main: "", long: "", site: "", empty: "", wide: "" };
  const client = () => `${origin}/clients/${made.main}`;
  const edit = () => `${client()}/intake/edit`;
  const site = (query: Readonly<Record<string, string>> = {}) =>
    `${origin}/sites/${made.site}?${new URLSearchParams(query).toString()}`;

  const go = (path: string) => () => tab.navigate(`${origin}${path}`);
  /** Presses the last button with this value: the hidden plain Save is first. */
  const press = (value: string) =>
    tab.evaluate(
      `[...document.querySelectorAll('main form button[value="${value}"]')].at(-1).click()`,
    );
  const submit = () =>
    tab.evaluate(`document.querySelector("main form [type=submit]").click()`);
  const fails = (method: string, path: RegExp, answer: Answer) => {
    proxy.use({ method, path, answer });
  };
  const down = (path: RegExp) => {
    fails("POST", path, { kind: "drop" });
  };

  let release = (): void => undefined;
  /** Holds the API's answer to a save until the state is done with. */
  const hold = (path: RegExp) => {
    const until = new Promise<void>((resolve) => {
      release = resolve;
    });
    fails("POST", path, { kind: "hold", until });
  };
  /** Lets a held answer go, and waits for the page it gives. */
  const done = (after: string) => async () => {
    release();
    if (!(await tab.until(after))) throw new Error(`never came: ${after}`);
  };
  const VERSIONS = /^\/v1\/sites\/[^/]+\/versions$/;
  const INTAKES = /\/intake\/versions$/;

  /** Folds the site page's file form open, with a file chosen or none. */
  const chooseFile = async (text?: string): Promise<void> => {
    await tab.navigate(site());
    await tab.evaluate(`(() => {
      const form = document.querySelector("${FILE_FORM}");
      form.open = true;
      const text = ${JSON.stringify(text ?? null)};
      if (text !== null) {
        const chosen = new DataTransfer();
        chosen.items.add(new File([text], "site.json", { type: "application/json" }));
        document.getElementById("site-file").files = chosen.files;
      }
    })()`);
  };
  const submitFile = () =>
    tab.evaluate(`document.querySelector("${FILE_FORM} button").click()`);
  const goodFile = async () =>
    JSON.stringify(await fixture("clovermint-lawn-co"));

  const heading = (text: string) =>
    `document.querySelector("main h1")?.textContent === ${JSON.stringify(text)}`;
  const at = (path: string) => `location.pathname === ${JSON.stringify(path)}`;
  const alerted = (text: string) =>
    `${ALERT} && document.activeElement.textContent.includes(${JSON.stringify(text)})`;
  const says = (text: string) =>
    `[...document.querySelectorAll('main [role="status"], main [role="alert"]')].some((e) => e.textContent.includes(${JSON.stringify(text)}))`;
  const waits = `document.querySelector("main form button[type=submit]:disabled") !== null`;
  const part = `document.querySelector("#inspector form") !== null`;
  const PROBLEM = "#problem-title";

  const signedOut: State[] = [
    { name: "login", open: go("/login"), there: at("/login"), bare: true },
    {
      name: "login, wrong password",
      open: () => signIn(audit, stack.users.member, "not-the-password"),
      there: alerted("don't match"),
      says: [danger(/^That email and password don't match an account\.$/)],
      bare: true,
    },
    {
      name: "login, too many tries",
      open: () => signIn(audit, stack.users.limited),
      there: alerted("Too many attempts."),
      says: [danger(/^Too many attempts\. Wait a minute, then try again\.$/)],
      bare: true,
    },
    {
      name: "login, sign-in service down",
      open: async () => {
        await fake("outage", { mode: "error" });
        await signIn(audit, stack.users.member);
        await fake("outage", { mode: "none" });
      },
      there: alerted("isn't reachable"),
      says: [danger(/^Sign-in isn't reachable right now\./)],
      bare: true,
    },
    {
      name: "login, session ended",
      open: go("/login?ended=1"),
      there: alerted("Your session ended"),
      says: [danger(/^Your session ended\. Sign in again\.$/)],
      bare: true,
    },
    {
      name: "login, signed out",
      open: go("/login?signed-out=1"),
      there: says("signed out"),
      says: [notice(/^You've signed out\.$/)],
      bare: true,
    },
    {
      name: "not on the team",
      open: () => signIn(audit, stack.users.stranger),
      there: at("/not-on-team"),
      bare: true,
    },
  ];

  const first: State[] = [
    {
      name: "home",
      open: () => signIn(audit, stack.users.member),
      there: heading("You're signed in"),
    },
    {
      name: "home, Account menu open",
      open: async () => {
        await tab.navigate(`${origin}/`);
        await tab.evaluate(
          `document.querySelector("header details").open = true`,
        );
      },
      there: `document.querySelector("header details").open`,
    },
    {
      name: "not found, outside the shell",
      open: go("/nowhere"),
      there: heading("Page not found"),
      bare: true,
    },
    {
      name: "clients, none yet",
      open: go("/clients"),
      there: heading("Clients"),
      empty: "No clients yet.",
    },
    {
      name: "problem, API down",
      open: async () => {
        fails("GET", /^\/v1\/me/, { kind: "drop" });
        await tab.navigate(`${origin}/clients`);
      },
      there: `document.querySelector("${PROBLEM}")?.textContent.includes("isn't reachable")`,
      says: [danger(/^Try again in a moment\. You're still signed in\.$/)],
    },
    {
      name: "problem, sign-in service down",
      open: async () => {
        fails("GET", /^\/v1\/me/, {
          kind: "problem",
          status: 503,
          code: "auth.unavailable",
        });
        await tab.navigate(`${origin}/clients`);
      },
      there: `document.querySelector("${PROBLEM}")?.textContent.includes("check your sign-in")`,
      says: [danger(/^Try again in a moment\. You're still signed in\.$/)],
    },
    {
      name: "problem, internal error on the page's own data",
      open: async () => {
        fails("GET", /^\/v1\/clients/, {
          kind: "problem",
          status: 500,
          code: "internal",
        });
        await tab.navigate(`${origin}/clients`);
      },
      there: `document.querySelector("${PROBLEM}")?.textContent.includes("on our side")`,
      says: [danger(/^Try again\. If it keeps happening, quote the reference/)],
    },
  ];

  const clients: State[] = [
    {
      name: "clients, a list with a very long name",
      open: async () => {
        const add = async (body: Record<string, string>): Promise<string> =>
          (await api<Id>("/clients", body)).id;
        const site = async (owner: string, name: string): Promise<string> =>
          (await api<Id>(`/clients/${owner}/sites`, { name })).id;
        made.none = await add({
          name: "Dogwood Detailing",
          business_kind: "auto",
          status: "lead",
        });
        made.main = await add({
          name: "Clovermint Lawn Co",
          business_kind: "home_services",
          contact_name: "Rowan Fictional",
          email: "rowan@clovermint.example",
          phone: "+15555550123",
          notes: "Prefers to be called in the afternoon.",
          status: "active",
        });
        made.long = await add({
          name: LONG,
          business_kind: "home_services",
          contact_name: LONG,
          email: `${"w".repeat(60)}@${"w".repeat(60)}.example`,
          notes: LONG,
          status: "active",
        });
        made.site = await site(made.main, "Clovermint website");
        made.empty = await site(made.main, "Second site");
        made.wide = await site(made.long, LONG);
        for (const [id, slug] of [
          [made.site, "clovermint-lawn-co"],
          [made.wide, "fern-and-fade-studio"],
        ] as const) {
          await api(`/sites/${id}/versions`, {
            base_version_id: null,
            site_file: await fixture(slug),
          });
        }
        await tab.navigate(`${origin}/clients`);
      },
      there: `document.querySelectorAll("main tbody tr").length === 3`,
    },
    {
      name: "new client",
      open: go("/clients/new"),
      there: `document.getElementById("name") !== null`,
    },
    {
      name: "new client, refused",
      open: async () => {
        await tab.navigate(`${origin}/clients/new`);
        await submit();
      },
      there: ALERT,
      says: [danger(/^Check these first /)],
    },
    {
      name: "new client, API down",
      open: async () => {
        await tab.navigate(`${origin}/clients/new`);
        await fill(tab, { name: "Fernbrook Gutters", business_kind: "trade" });
        down(/^\/v1\/clients$/);
        await submit();
      },
      there: alerted("isn't reachable"),
      says: [failed],
    },
    {
      name: "new client, adding",
      open: async () => {
        await tab.navigate(`${origin}/clients/new`);
        await fill(tab, { name: "Fernbrook Gutters", business_kind: "trade" });
        hold(/^\/v1\/clients$/);
        await submit();
      },
      there: waits,
      says: [adding],
      done: done(heading("Fernbrook Gutters")),
    },
    {
      name: "client, nothing yet",
      open: () => tab.navigate(`${origin}/clients/${made.none}`),
      there: heading("Dogwood Detailing"),
      empty: "No sites yet.",
    },
    {
      name: "client, site name refused",
      open: async () => {
        await tab.navigate(`${origin}/clients/${made.none}`);
        await submit();
      },
      there: ALERT,
      says: [danger(/^Give the site a name\.$/)],
      empty: "No sites yet.",
    },
    {
      name: "client, API down on Add site",
      open: async () => {
        await tab.navigate(`${origin}/clients/${made.none}`);
        await fill(tab, { name: "Dogwood" });
        down(/\/sites$/);
        await submit();
      },
      there: alerted("isn't reachable"),
      says: [failed],
      empty: "No sites yet.",
    },
    {
      name: "client, adding a site",
      open: async () => {
        await tab.navigate(`${origin}/clients/${made.none}`);
        await fill(tab, { name: "Dogwood" });
        hold(/\/sites$/);
        await submit();
      },
      there: waits,
      says: [adding],
      done: done(heading("Dogwood")),
    },
    {
      name: "not found, an unknown client",
      open: go(`/clients/${UNKNOWN}`),
      there: heading("Page not found"),
    },
    {
      name: "not found, an unknown site",
      open: go(`/sites/${UNKNOWN}`),
      there: heading("Page not found"),
    },
  ];

  const intakeForm = `document.getElementById("business-trade") !== null`;
  const intake: State[] = [
    {
      name: "intake, nothing saved",
      open: () => tab.navigate(`${client()}/intake`),
      there: heading("Intake: Clovermint Lawn Co"),
      empty: "Nothing has been saved yet.",
      title: "Intake",
    },
    {
      name: "intake form, empty",
      open: () => tab.navigate(edit()),
      there: intakeForm,
      title: "Edit intake",
    },
    {
      name: "intake form, saving",
      open: async () => {
        await tab.navigate(edit());
        await fill(tab, { "business.trade": "lawn care" });
        hold(INTAKES);
        await press("save");
      },
      there: waits,
      says: [saving],
      done: done(says("Saved as version 1.")),
    },
    {
      // The same page: what the last state's save left.
      name: "intake form, saved for the first time",
      open: () => Promise.resolve(),
      there: says("Saved as version 1."),
      says: [saved],
      never: "Nothing is saved yet.",
    },
    {
      name: "intake form, more rows",
      open: async () => {
        await tab.navigate(edit());
        await press("more");
      },
      there: says("Saved as version"),
      says: [saved],
    },
    {
      name: "intake form, refused",
      open: async () => {
        await tab.navigate(edit());
        await fill(tab, { "contact.phone": "555-0199" });
        await press("save");
      },
      there: ALERT,
      says: [danger(/^Nothing was saved\. Check this first /)],
    },
    {
      name: "intake form, someone else saved",
      open: async () => {
        await tab.navigate(edit());
        await saveIntakeElsewhere(audit, made.main);
        await press("save");
      },
      there: ALERT,
      says: [conflict],
    },
    {
      name: "intake form, API down",
      open: async () => {
        await tab.navigate(edit());
        down(INTAKES);
        await press("save");
      },
      there: ALERT,
      says: [failed],
    },
    {
      name: "client, intake draft",
      open: () => tab.navigate(client()),
      there: `document.querySelector("main").innerText.includes("Draft:")`,
    },
    {
      name: "intake, draft",
      open: () => tab.navigate(`${client()}/intake`),
      there: `document.querySelector("main").innerText.includes("Still needed")`,
    },
    {
      name: "client, complete with sites",
      open: async () => {
        await tab.navigate(edit());
        await fill(tab, COMPLETE);
        await press("save");
        await tab.until(says("It has everything it needs."));
        await tab.navigate(client());
      },
      there: `document.querySelector("main").innerText.includes("Complete")`,
    },
    {
      name: "intake, complete",
      open: () => tab.navigate(`${client()}/intake`),
      there: `document.querySelector("main").innerText.includes("Complete")`,
    },
  ];

  const parts: State[] = [
    {
      name: "site, no version",
      open: () => tab.navigate(`${origin}/sites/${made.empty}`),
      there: heading("Second site"),
      empty: "No version yet.",
    },
    ...[375, 768, 1280].map((width): State => ({
      name: `site, no part chosen, preview at ${String(width)}`,
      open: () => tab.navigate(site({ width: String(width) })),
      there: `document.querySelector("main iframe")?.width === "${String(width)}"`,
      preview: true,
    })),
    {
      name: "site, page not in this version",
      open: () => tab.navigate(site({ page: "gone" })),
      there: says("That page isn't in this version"),
      says: [quiet(/^That page isn't in this version, so the preview shows/)],
    },
    ...(
      [
        ["Business", "business"],
        ["a page", "page:"],
        ["Photos and videos", "media"],
        ["Look", "look"],
        ["Main button", "action"],
        ["Sections", "sections:"],
      ] as const
    ).map(([label, key]): State => ({
      name: `site, ${label}`,
      open: () => tab.navigate(site({ part: key })),
      there: part,
    })),
    {
      name: "site, part picker and file form open",
      open: async () => {
        await tab.navigate(site({ part: "business" }));
        await tab.evaluate(
          `document.querySelectorAll("main details:has(a, #site-file)").forEach((e) => { e.open = true; })`,
        );
      },
      there: `document.querySelector("${FILE_FORM}").open`,
    },
  ];

  const business = () => tab.navigate(site({ part: "business" }));
  const sections = () => tab.navigate(site({ part: "sections:" }));
  const answers: State[] = [
    {
      name: "site, saving",
      open: async () => {
        await business();
        hold(VERSIONS);
        await press("save");
      },
      there: waits,
      says: [saving],
      done: done(says("Saved as version")),
    },
    {
      name: "site, saved",
      open: () => Promise.resolve(),
      there: says("Saved as version"),
      says: [saved],
    },
    {
      name: "site, refused",
      open: async () => {
        await business();
        await fill(tab, { "business.tagline": "" });
        await press("save");
      },
      there: ALERT,
      says: [danger(/^Nothing was saved\. Check this first /)],
    },
    {
      name: "site, someone else saved",
      open: async () => {
        await business();
        await saveSiteElsewhere(audit, made.site);
        await press("save");
      },
      there: ALERT,
      says: [conflict],
    },
    {
      name: "site, API down",
      open: async () => {
        await business();
        down(VERSIONS);
        await press("save");
      },
      there: ALERT,
      says: [failed],
    },
    {
      name: "site, a list changed",
      open: async () => {
        await sections();
        await press("down:pages[0].sections[0]");
      },
      there: says("Moved the"),
      says: [notice(/^Moved the .* down\. Nothing is saved until you press/)],
    },
    {
      name: "site, asking to remove a section",
      open: async () => {
        await sections();
        await press("remove:pages[0].sections[1]");
      },
      there: ALERT,
      says: [danger(/^Remove the .*\? .* Yes, remove it Keep it$/)],
    },
    {
      name: "site, a colour that doesn't read well",
      open: async () => {
        await tab.navigate(site({ part: "look" }));
        await fill(tab, { "theme.primary_colour": "#ffcc00" });
        await press("save");
      },
      there: ALERT,
      says: [danger(/doesn't read well/)],
    },
    {
      name: "site, a newer version arrived",
      open: async () => {
        await business();
        await saveSiteElsewhere(audit, made.site);
        // The page asks every few seconds: two waits are more than enough.
        const arrived = `document.querySelector("[data-live-version]").textContent !== ""`;
        if (!(await tab.until(arrived))) await tab.until(arrived);
      },
      there: `document.querySelector("[data-live-version]").textContent.startsWith("Now showing version")`,
    },
    {
      name: "site file form, no file chosen",
      open: async () => {
        await chooseFile();
        await submitFile();
      },
      there: ALERT,
      says: [danger(/^Choose a site file to save\.$/)],
    },
    {
      name: "site file form, not a site file",
      open: async () => {
        await chooseFile(`{"schema_version":2}`);
        await submitFile();
      },
      there: ALERT,
      says: [danger(/^The site file has problems, so it wasn't saved\.$/)],
    },
    {
      name: "site file form, saving",
      open: async () => {
        await chooseFile(await goodFile());
        hold(VERSIONS);
        await submitFile();
      },
      there: `document.querySelector("${FILE_FORM} button:disabled") !== null`,
      says: [saving],
      done: done(says("Saved as version")),
    },
    {
      name: "site file form, saved",
      open: () => Promise.resolve(),
      there: says("Saved as version"),
      says: [saved],
    },
    {
      name: "site file form, someone else saved",
      open: async () => {
        await chooseFile(await goodFile());
        await saveSiteElsewhere(audit, made.site);
        await submitFile();
      },
      there: ALERT,
      says: [conflict],
    },
    {
      name: "site file form, API down",
      open: async () => {
        await chooseFile(await goodFile());
        down(VERSIONS);
        await submitFile();
      },
      there: ALERT,
      says: [failed],
    },
  ];

  /** The pages as they are with JavaScript off: only what the server drew. */
  const withoutScripts: State[] = (
    [
      ["home", () => `${origin}/`],
      ["clients", () => `${origin}/clients`],
      ["new client", () => `${origin}/clients/new`],
      ["client", client],
      ["intake form", edit],
      ["site, Business", () => site({ part: "business" })],
      ["site, Sections", () => site({ part: "sections:" })],
    ] as const
  ).map(([name, url]): State => ({
    name: `JavaScript off: ${name}`,
    open: () => tab.navigate(url()),
    there: `document.querySelector("main h1") !== null`,
    plain: true,
  }));

  const last: State[] = [
    ...(
      [
        ["client", () => `/clients/${made.long}`],
        ["intake", () => `/clients/${made.long}/intake`],
        ["intake form", () => `/clients/${made.long}/intake/edit`],
        ["site, Business", () => `/sites/${made.wide}?part=business`],
      ] as const
    ).map(([name, path]): State => ({
      name: `very long name: ${name}`,
      open: async () => {
        const theirs = `/clients/${made.long}/intake`;
        if ((await api<IntakeNow>(theirs)).current === null) {
          const { current } = await api<IntakeNow>(
            `/clients/${made.main}/intake`,
          );
          await api(`${theirs}/versions`, {
            base_version_id: null,
            intake: { ...current?.intake, notes: LONG },
          });
        }
        await tab.navigate(`${origin}${path()}`);
      },
      there: `document.querySelector("main h1").textContent.includes("${LONG}")`,
    })),
    ...(
      [
        ["client", client, "Archived"],
        ["intake", () => `${client()}/intake`, "Complete"],
        ["intake form", edit, "This client is archived"],
        [
          "site, Business",
          () => site({ part: "business" }),
          "client is archived",
        ],
      ] as const
    ).map(([name, url, words]): State => ({
      name: `archived: ${name}`,
      open: async () => {
        const { status } = await api<{ readonly status: string }>(
          `/clients/${made.main}`,
        );
        if (status !== "archived") {
          await api(`/clients/${made.main}/archive`, {});
        }
        await tab.navigate(url());
      },
      there: `document.querySelector("main").innerText.includes("${words}")`,
    })),
    {
      name: "outage page (503)",
      open: async () => {
        await fake("token-lifetime", { seconds: 1 });
        await signIn(audit, stack.users.admin);
        await sleep(1_300);
        await fake("outage", { mode: "error", keys: true });
        await tab.navigate(`${origin}/clients`);
        await fake("outage", { mode: "none" });
        await fake("token-lifetime", { seconds: 3600 });
      },
      there: heading("We can't check your sign-in right now"),
      says: [danger(/^Supabase, which checks sign-ins, isn't answering\./)],
      bare: true,
    },
    {
      name: "JavaScript off: login",
      open: async () => {
        await tab.send("Network.clearBrowserCookies");
        await tab.navigate(`${origin}/login`);
      },
      there: at("/login"),
      bare: true,
      plain: true,
    },
  ];

  return [
    ...signedOut,
    ...first,
    ...clients,
    ...intake,
    ...parts,
    ...answers,
    ...withoutScripts,
    ...last,
  ];
}
