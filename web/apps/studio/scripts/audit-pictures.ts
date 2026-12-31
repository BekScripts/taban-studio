/**
 * The pictures for a visual review (#86): home, clients, a client, the intake
 * form and the site editor, at 375, 768 and 1280px, as big as the window.
 *
 *   node scripts/check-browser.ts --audit --pictures <folder>
 *
 * They hold fictional names only. For the editor, the site's own heading must
 * be in sight inside the preview, and the picture must not be flat there: a
 * blank frame fails.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { SAVE, fill, fixture, signIn } from "./audit-states.ts";
import type { Audit } from "./audit-states.ts";
import type { Report } from "./check-audit.ts";
import { Watcher, inFrame, previewFrame } from "./check-preview.ts";
import type { StudioTab } from "./studio-tab.ts";

const WINDOWS = [
  [375, 812],
  [768, 1024],
  [1280, 800],
] as const;

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A PNG of the window, or of a part of it, in base64. */
async function picture(tab: StudioTab, clip?: Box): Promise<string> {
  const answer = await tab.send("Page.captureScreenshot", {
    format: "png",
    ...(clip === undefined ? {} : { clip: { ...clip, scale: 1 } }),
  });
  return (answer.result as unknown as { data: string }).data;
}

/** How many colours a PNG holds, counted in the page itself. */
async function colours(tab: StudioTab, png: string): Promise<number> {
  return Number(
    await tab.evaluate(`(async () => {
      const bytes = Uint8Array.from(atob(${JSON.stringify(png)}), (c) => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, image.height);
      return new Set(new Uint32Array(data.buffer)).size;
    })()`),
  );
}

/** Where the site's own heading is in the window, or why it isn't there. */
async function headingInFrame(
  tab: StudioTab,
  watcher: Watcher,
): Promise<Box | string> {
  const frame = await previewFrame(tab, watcher);
  if (frame === undefined) return "the preview never loaded";
  await tab.evaluate(
    `(() => {
      const frame = document.querySelector("main iframe");
      // On a phone the preview is further down: show it from its choices on.
      if (frame.getBoundingClientRect().top > innerHeight / 2)
        frame.closest("section").scrollIntoView({ block: "start" });
    })()`,
  );
  const inside = (await inFrame(
    tab,
    frame,
    `(() => {
      const h1 = document.querySelector("h1");
      if (!h1?.checkVisibility()) return null;
      const { x, y, width, height } = h1.getBoundingClientRect();
      return { x, y, width, height };
    })()`,
  )) as Box | null;
  if (inside === null) return "the site has no heading in sight";
  const outside = (await tab.evaluate(`(() => {
    const { x, y, right, bottom } = document.querySelector("main iframe").getBoundingClientRect();
    return { x, y, width: Math.min(right, innerWidth) - x, height: Math.min(bottom, innerHeight) - y };
  })()`)) as Box;
  const box = { ...inside, x: outside.x + inside.x, y: outside.y + inside.y };
  return inside.y >= 0 &&
    inside.height > 0 &&
    inside.y + inside.height <= outside.height
    ? box
    : `the site's heading is out of the picture (${JSON.stringify({ inside, outside })})`;
}

/** Takes the fifteen pictures into `folder`, from an empty team app. */
export async function takePictures(
  audit: Audit,
  folder: string,
  report: Report,
): Promise<void> {
  const { tab, api, origin, stack } = audit;
  await mkdir(folder, { recursive: true });
  const watcher = new Watcher(tab, origin);
  await watcher.start();
  await tab.size(1280);
  await signIn(audit, stack.users.member);
  const add = async (name: string, kind: string, status: string) =>
    (
      await api<{ id: string }>("/clients", {
        name,
        business_kind: kind,
        contact_name: "Rowan Fictional",
        email: "rowan@example.com",
        phone: "+15555550123",
        status,
      })
    ).id;
  await add("Copperlark Plumbing", "trade", "lead");
  await add("Fern and Fade Studio", "beauty", "active");
  const client = await add("Clovermint Lawn Co", "home_services", "active");
  const site = (
    await api<{ id: string }>(`/clients/${client}/sites`, {
      name: "Clovermint website",
    })
  ).id;
  await api(`/sites/${site}/versions`, {
    base_version_id: null,
    site_file: await fixture("clovermint-lawn-co"),
  });
  const edit = `${origin}/clients/${client}/intake/edit`;
  await tab.navigate(edit);
  await fill(tab, {
    "business.trade": "lawn care",
    "business.service_areas": "Springfield\nChatham",
  });
  await tab.evaluate(`document.querySelector(${JSON.stringify(SAVE)}).click()`);
  await tab.until(
    `document.activeElement?.textContent.startsWith("Saved as version")`,
  );

  for (const [width, height] of WINDOWS) {
    await tab.size(width, height);
    for (const [name, path] of [
      ["home", "/"],
      ["clients", "/clients"],
      ["client", `/clients/${client}`],
      ["intake-form", `/clients/${client}/intake/edit`],
      ["editor", `/sites/${site}?part=business`],
    ] as const) {
      const file = `${name}-${String(width)}.png`;
      await tab.navigate(`${origin}${path}`);
      await tab.evaluate("document.fonts.ready.then(() => true)");
      let wrong = "";
      if (name === "editor") {
        const heading = await headingInFrame(tab, watcher);
        if (typeof heading === "string") wrong = heading;
        else {
          const found = await colours(tab, await picture(tab, heading));
          if (found < 8) wrong = `flat: ${String(found)} colours`;
        }
      }
      await writeFile(
        join(folder, file),
        Buffer.from(await picture(tab), "base64"),
      );
      report(
        wrong === "",
        `picture ${file}${wrong === "" ? "" : `: ${wrong}`}`,
      );
    }
  }
}
