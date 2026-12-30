/**
 * The site preview's frame: one page of one saved version of a site,
 * rendered from its site file. The `/sites/[siteId]` page shows it in a
 * sandboxed `<iframe>`.
 *
 * The only route in the Pages Router. An App Router route handler is
 * compiled against React's server build, which has no `createContext` and
 * refuses `react-dom/server`; the section library needs both. Here it gets
 * the ordinary React. It should move back to the App Router once the
 * sections can render there.
 *
 * - GET and HEAD only; anything else is 405.
 * - `requireMemberApi()` first: the API decides who may see it.
 * - Every answer carries the frame's own headers (`applyPreviewHeaders`),
 *   which sandbox it, whatever the proxy did.
 * - It renders what the API returns, which the API has checked; nothing from
 *   the site file or the request is logged.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import type { SiteFile } from "@taban/site-types";

import { applyPreviewHeaders } from "../../../../../lib/headers.ts";
import { isUuid } from "../../../../../lib/ids.ts";
import { requireMemberApi } from "../../../../../lib/member-api.ts";
import {
  previewPage,
  previewPages,
  previewWidth,
} from "../../../../../lib/preview.ts";
import {
  framePage,
  renderPreviewPage,
} from "../../../../../lib/render-preview.ts";

/** A query value, or undefined if it is missing, repeated or too long. */
function one(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" && value.length <= 200 ? value : undefined;
}

export default async function previewFrame(
  req: NextApiRequest,
  res: NextApiResponse,
): Promise<void> {
  applyPreviewHeaders({ set: (name, value) => res.setHeader(name, value) });
  const send = (status: number, html: string): void => {
    res.status(status).setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(req.method === "HEAD" ? undefined : html);
  };
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    send(405, framePage("The preview can only be read."));
    return;
  }
  const gate = await requireMemberApi(req.headers);
  if (!gate.ok) {
    if (gate.reason === "signed-out")
      send(401, framePage("Your session ended: reload the page."));
    else send(503, framePage("The preview couldn't load: try again."));
    return;
  }

  const siteId = one(req.query.siteId) ?? "";
  const versionId = one(req.query.versionId) ?? "";
  const missing = (): void => {
    send(404, framePage("This page of the site isn't there."));
  };
  if (!isUuid(siteId) || !isUuid(versionId)) {
    missing();
    return;
  }
  const version = await gate.services.getSiteVersion(siteId, versionId);
  if (!version.ok) {
    if (
      version.failure.kind === "problem" &&
      version.failure.problem.status === 404
    )
      missing();
    else send(503, framePage("The preview couldn't load: try again."));
    return;
  }
  const siteFile = version.data.site_file as unknown as SiteFile;
  const { page, found } = previewPage(
    previewPages(siteFile),
    one(req.query.page),
  );
  if (page === undefined || !found) {
    missing();
    return;
  }
  const width = previewWidth(one(req.query.width));
  let html: string;
  try {
    html = await renderPreviewPage(siteFile, page.slug, {
      id: siteId,
      width: width.pixels,
    });
  } catch {
    send(500, framePage("This page couldn't be drawn."));
    return;
  }
  send(200, html);
}
