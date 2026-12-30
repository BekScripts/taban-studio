/**
 * `GET /sites/[siteId]/current`: which version of a site is current, for the
 * preview's live-update widget. Small on purpose: an id and a number, never
 * the site file. The widget asks every few seconds while its tab is visible.
 *
 * The newest version is the current one: every save, a restore included,
 * saves a new version (task 2.9). So this reads the versions list, newest
 * first, one item long, and the API needs no route of its own for it.
 */
import { NextResponse } from "next/server";

import { isUuid } from "../../../../../lib/ids.ts";
import { requireMember } from "../../../../../lib/member.ts";
import { shown, teamServices } from "../../../../../lib/services.ts";

/** What the widget reads: the current version, or nulls before the first. */
interface CurrentVersion {
  readonly versionId: string | null;
  readonly number: number | null;
}

export async function GET(
  _request: Request,
  { params }: { readonly params: Promise<{ readonly siteId: string }> },
): Promise<NextResponse> {
  const gate = await requireMember();
  if (!gate.ok) return NextResponse.json({}, { status: 503 });
  const { siteId } = await params;
  if (!isUuid(siteId)) return NextResponse.json({}, { status: 404 });
  const latest = await (await teamServices()).latestSiteVersion(siteId);
  if (latest.ok) {
    const current: CurrentVersion = {
      versionId: latest.data?.id ?? null,
      number: latest.data?.number ?? null,
    };
    return NextResponse.json(current);
  }
  const { failure } = latest;
  if (failure.kind === "problem" && failure.problem.code === "site.not_found")
    return NextResponse.json({}, { status: 404 });
  // Redirects for a session that ended; anything else is for later.
  await shown(failure, gate.path);
  return NextResponse.json({}, { status: 503 });
}
