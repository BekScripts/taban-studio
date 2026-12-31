/**
 * The team app by keyboard alone (#86), for `make check-studio-browser`: real
 * key presses at 1280px, 375px and 200% zoom, with JavaScript on and off.
 *
 * K1 signs in; K2 adds a client and a site; K3 fills and saves the intake;
 * K4 opens a site, changes a section, saves it and meets someone else's save;
 * K5 changes the preview's width; K6 signs out. On the way, every page is
 * walked with Tab to its end and back with Shift+Tab. At every stop:
 *
 * - a focus ring is drawn;
 * - of nine points across the control, at least one is uncovered, so a bar
 *   that sticks to the screen never hides it whole;
 * - the order is the page's, every control is reached, and Tab leaves the
 *   page at the end.
 *
 * After every save, refusal, conflict and page change, what has the focus is
 * checked by its words, and must be in sight.
 */
import { setTimeout as sleep } from "node:timers/promises";

import {
  FOCUSED,
  SAVED_IN_SIGHT,
  UNREACHED,
  startWalk,
  stop,
} from "./audit-probes.ts";
import type { Stop } from "./audit-probes.ts";
import {
  SAVE,
  fixture,
  saveIntakeElsewhere,
  saveSiteElsewhere,
} from "./audit-states.ts";
import type { Audit } from "./audit-states.ts";
import type { Report } from "./check-audit.ts";
import { within } from "./studio-tab.ts";

const SUBMIT = "main form button[type=submit]";
const WINDOWS = [
  ["1280px", 1280, 800, 1],
  ["375px", 375, 800, 1],
  ["200% zoom", 640, 400, 2],
] as const;

/** One set of walks: a window, with JavaScript on or off. */
async function walks(
  audit: Audit,
  scripts: boolean,
  [label, width, height, scale]: (typeof WINDOWS)[number],
  report: Report,
): Promise<void> {
  const { tab, origin, api, stack } = audit;
  const how = `at ${label}, JavaScript ${scripts ? "on" : "off"}`;
  let wrong: string[] = [];
  let stops = 0;
  const must = (ok: boolean, what: string): void => {
    if (!ok) wrong.push(what);
  };

  /** Tabs from one end of the page as it stands to the other. */
  const walk = async (page: string): Promise<void> => {
    for (const back of [false, true]) {
      await tab.evaluate(startWalk(back));
      const found: string[] = [];
      let same = 0;
      let left = false;
      for (let presses = 0; presses < 1_500 && !left; presses++) {
        await tab.press("Tab", back);
        let at = (await tab.evaluate(stop(back))) as Stop;
        // Going into the preview, the focus is nowhere for a moment.
        for (let tries = 0; at.name === "" && tries < 4; tries++) {
          await sleep(50);
          at = (await tab.evaluate(stop(back))) as Stop;
        }
        found.push(...at.wrong);
        if (at.name === "" || at.seen) left = true;
        else if (!at.again) {
          stops += 1;
          same = 0;
        } else {
          same += 1;
          // A time field has four parts; the preview's site has many links.
          if (same > (at.frame ? 200 : 8)) {
            found.push(`stuck at ${at.name}`);
            break;
          }
        }
      }
      if (!left) found.push("never left the page");
      else found.push(...(await tab.list(UNREACHED)));
      wrong.push(
        ...found.map((line) => `${page}${back ? ", backwards" : ""}: ${line}`),
      );
    }
  };
  /** Goes to a control with Tab, and presses Enter on it. */
  const enter = async (
    selector: string,
    waitForLoad: boolean,
  ): Promise<void> => {
    must(await tab.tabTo(selector, 400), `reach ${selector}`);
    const loaded = waitForLoad ? tab.nextLoad() : undefined;
    await tab.press("Enter");
    await loaded;
  };
  /** What has the focus, by its role and words, must be this, and in sight. */
  const focus = async (expected: RegExp, after: string): Promise<void> => {
    let now = "";
    // The answer has to come from the API, and an effect then moves the focus.
    for (let tries = 0; tries < 50; tries++) {
      now = await tab.text(FOCUSED).catch(() => "a page still loading");
      if (expected.test(now) && !now.includes("(out of sight")) return;
      await sleep(100);
    }
    wrong.push(`after ${after}, the focus is on ${now}`);
  };
  /** After a move to another page: its h1, and the first Tab on it. */
  const arrive = async (h1: string, after: string): Promise<void> => {
    must(
      await tab.until(
        `document.querySelector("main h1")?.textContent === ${JSON.stringify(h1)}`,
      ),
      `${h1} after ${after}`,
    );
    await tab.press("Tab");
    const now = await tab.text(FOCUSED);
    must(
      now !== "nothing" && !now.includes("(out of sight"),
      `the first Tab after ${after} is on ${now}`,
    );
  };
  const open = (path: string) => tab.navigate(`${origin}${path}`);
  const finish = (what: string): void => {
    const once = [...new Set(wrong)];
    report(
      once.length === 0,
      `keyboard, ${what} ${how} (${String(stops)} stops)${once.length === 0 ? "" : `: ${once.join("; ")}`}`,
    );
    wrong = [];
    stops = 0;
  };
  /** Runs one workflow, so one that breaks doesn't stop the rest. */
  const workflow = async (
    what: string,
    steps: () => Promise<void>,
  ): Promise<void> => {
    try {
      await within(240, steps());
    } catch (error) {
      wrong.push(error instanceof Error ? error.message : String(error));
    }
    finish(what);
  };

  await tab.scripts(scripts);
  await tab.size(width, height, scale);

  await workflow("K1 signs in", async () => {
    await tab.send("Network.clearBrowserCookies");
    await open("/login");
    await walk("login");
    const { email, password } = stack.users.member;
    for (const typed of ["not-the-password", password]) {
      await open("/login");
      must(await tab.tabTo("#email"), "reach Email");
      await tab.type(email);
      must(await tab.tabTo("#password"), "reach Password");
      await tab.type(typed);
      const loaded = tab.nextLoad();
      await tab.press("Enter");
      await loaded;
      if (typed !== password)
        await focus(/^alert: That email and password/, "a wrong password");
    }
    await arrive("You're signed in", "signing in");
    await walk("home");
  });

  const name = `Juniper Row ${label} ${scripts ? "on" : "off"}`;
  let client = "";
  let site = "";
  await workflow("K2 adds a client and a site", async () => {
    await open("/clients");
    await walk("clients");
    await open("/clients");
    await enter('main a[href="/clients/new"]', !scripts);
    await arrive("Add a client", "Add a client");
    await walk("new client");
    await open("/clients/new");
    await enter(SUBMIT, !scripts);
    await focus(/^alert: Check these first/, "an empty client");
    await walk("new client, refused");
    must(await tab.tabTo("#name", 60), "reach the name");
    await tab.type(name);
    must(await tab.tabTo("#business_kind"), "reach Kind of business");
    await tab.letter("f");
    await enter(SUBMIT, !scripts);
    await arrive(name, "adding a client");
    client = (await tab.text("location.pathname")).split("/").at(-1) ?? "";
    await walk("client");
    await open(`/clients/${client}`);
    await enter(SUBMIT, !scripts);
    await focus(/^alert: Give the site a name/, "a site with no name");
    must(await tab.tabTo("#site-name"), "reach the site's name");
    await tab.type("Juniper site");
    await enter(SUBMIT, !scripts);
    await arrive("Juniper site", "adding a site");
    site = (await tab.text("location.pathname")).split("/").at(-1) ?? "";
    await walk("site, no version");
  });

  await workflow("K3 fills and saves the intake", async () => {
    const edit = `/clients/${client}/intake/edit`;
    const savedLine = /^status: Saved as version \d+\. /;
    await open(edit);
    await walk("intake form");
    await open(edit);
    must(await tab.tabTo("#business-trade", 60), "reach what they do");
    await tab.type("bakery");
    await enter(SAVE, !scripts);
    await focus(savedLine, "saving the intake");
    must(
      await tab.until(SAVED_IN_SIGHT),
      "the saved line in sight without scrolling",
    );
    await walk("intake form, saved");
    await open(edit);
    await enter('main button[value="more"]', !scripts);
    await focus(savedLine, "adding rows");
    await open(edit);
    must(await tab.tabTo("#contact-phone", 120), "reach the phone number");
    await tab.type("555-0199");
    await enter(SAVE, !scripts);
    await focus(/^alert: Nothing was saved\. Check this first/, "a refusal");
    await walk("intake form, refused");
    await open(edit);
    await saveIntakeElsewhere(audit, client);
    await enter(SAVE, !scripts);
    await focus(/^alert: Someone else saved this intake/, "a conflict");
    await walk("intake form, conflict");
    await enter('button[value="overwrite"]', !scripts);
    await focus(savedLine, "saving over it");
    await open(`/clients/${client}/intake`);
    await walk("intake");
  });

  await workflow("K4 changes and saves a site", async () => {
    const at = (part: string) =>
      `/sites/${site}?${new URLSearchParams({ part }).toString()}`;
    const savedLine = /^status: Saved as version \d+\. The preview shows it\.$/;
    await api(`/sites/${site}/versions`, {
      base_version_id: null,
      site_file: await fixture("clovermint-lawn-co"),
    });
    await open(`/sites/${site}`);
    if (width < 1200) await enter("main nav > details > summary", false);
    await enter(
      'main nav a[href*="part=sections%3A&"], main nav a[href$="part=sections%3A"]',
      true,
    );
    await arrive("Juniper site", "choosing Sections");
    await open(at("sections:"));
    await walk("site, Sections");
    await open(at("sections:"));
    await enter('main button[value="down:pages[0].sections[0]"]', !scripts);
    if (scripts) await focus(/^status: Moved the /, "moving a section");
    await enter(SAVE, !scripts);
    await focus(savedLine, "saving the section");
    await walk("site, saved");
    await saveSiteElsewhere(audit, site);
    await enter(SAVE, !scripts);
    await focus(/^alert: Someone else saved this site/, "a conflict");
    await walk("site, conflict");
    await enter('button[value="overwrite"]', !scripts);
    await focus(savedLine, "saving over it");
    await open(at("sections:"));
    await enter('main button[value="remove:pages[0].sections[1]"]', !scripts);
    await focus(/^alert: Remove the /, "asking to remove a section");
    await walk("site, asking to remove a section");
    for (const part of ["business", "page:", "media", "look", "action"]) {
      await open(at(part));
      await walk(`site, ${part}`);
    }
  });

  await workflow("K5 changes the preview's width", async () => {
    await open(`/sites/${site}`);
    await enter(
      'nav[aria-labelledby="widths-label"] a[href*="width=768"]',
      true,
    );
    await arrive("Juniper site", "choosing Tablet");
    must(
      (await tab.text(`document.querySelector("main iframe").width`)) === "768",
      "the preview at 768px",
    );
    await walk("site, preview at 768");
  });

  await workflow("K6 signs out", async () => {
    await open("/");
    if (width < 768) await enter("header summary", false);
    await enter('form[action="/auth/sign-out"] button', true);
    await focus(/: You've signed out\.$/, "signing out");
    await walk("login, signed out");
  });
  await tab.scripts(true);
}

/** Every workflow, in every window, with JavaScript on and off. */
export async function checkKeyboard(
  audit: Audit,
  report: Report,
): Promise<void> {
  for (const scripts of [true, false]) {
    for (const window of WINDOWS) await walks(audit, scripts, window, report);
  }
}
