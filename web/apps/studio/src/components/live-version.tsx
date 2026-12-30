"use client";

/**
 * Keeps a site's preview current: asks the team app every few seconds, while
 * the tab is visible, which version is current (`/sites/[siteId]/current`),
 * and when a newer one was saved (from another tab, another person, or the
 * API) has the server draw the page again, so the frame shows it. It says
 * so in a polite live region.
 *
 * Without JavaScript none of this runs: the page's "Check for a newer
 * version" link reloads it, and a `<noscript>` line says so. The widget holds
 * no token; its requests carry the session cookie like any other.
 */
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { answerFrom, createPoller } from "../lib/live-version.ts";
import type { Answer } from "../lib/live-version.ts";

async function ask(siteId: string, shown: string | null): Promise<Answer> {
  try {
    const response = await fetch(
      `/sites/${encodeURIComponent(siteId)}/current`,
      { cache: "no-store", headers: { accept: "application/json" } },
    );
    const type = response.headers.get("content-type") ?? "";
    const body: unknown = type.startsWith("application/json")
      ? await response.json()
      : null;
    return answerFrom(response, body, shown);
  } catch {
    return "failed";
  }
}

export function LiveVersion({
  siteId,
  versionId,
  number,
  className,
}: {
  readonly siteId: string;
  /** The version the page shows, or null before the first save. */
  readonly versionId: string | null;
  readonly number: number | null;
  readonly className?: string | undefined;
}) {
  const router = useRouter();
  const shown = useRef(versionId);
  const [stopped, setStopped] = useState(false);
  const [said, setSaid] = useState("");
  const last = useRef(number);

  useEffect(() => {
    shown.current = versionId;
    if (number !== null && number !== last.current)
      setSaid(`Now showing version ${String(number)}.`);
    last.current = number;
  }, [versionId, number]);

  useEffect(() => {
    const poller = createPoller({
      ask: () => ask(siteId, shown.current),
      onNewer: () => {
        router.refresh();
      },
      onStopped: () => {
        setStopped(true);
      },
      isVisible: () => document.visibilityState === "visible",
    });
    const changed = (): void => {
      poller.visibilityChanged();
    };
    document.addEventListener("visibilitychange", changed);
    poller.start();
    return () => {
      document.removeEventListener("visibilitychange", changed);
      poller.stop();
    };
  }, [siteId, router]);

  return (
    <p role="status" data-live-version="" className={className}>
      {stopped ? "Live updates stopped: reload the page." : said}
    </p>
  );
}
