/**
 * `/sites/[siteId]`: a site's preview and, until generation and editing
 * arrive, the form that saves a site file from disk as its next version.
 *
 * The preview is the current version, rendered by the frame's route in a
 * sandboxed `<iframe>`: the rendered site is untrusted content in the team
 * app. It never gets `allow-same-origin`, so nothing in a site file can reach
 * the app's cookies, pages or API. The page and the width are plain links in
 * the URL, so they work with JavaScript off. With JavaScript, `LiveVersion`
 * draws the page again when a newer version is saved.
 */
import Link from "next/link";
import { notFound } from "next/navigation";

import { LiveVersion } from "../../../../components/live-version.tsx";
import { Problem } from "../../../../components/problem.tsx";
import { SiteVersionForm } from "../../../../components/site-version-form.tsx";
import { PREVIEW_SANDBOX } from "../../../../lib/headers.ts";
import { isUuid } from "../../../../lib/ids.ts";
import { requireMember } from "../../../../lib/member.ts";
import {
  PHONE,
  PREVIEW_WIDTHS,
  previewPage,
  previewPages,
  previewWidth,
} from "../../../../lib/preview.ts";
import { previewFrameHref, sitePreviewHref } from "../../../../lib/routes.ts";
import { shown, teamServices } from "../../../../lib/services.ts";
import styles from "../sites.module.css";

import { saveVersion } from "./actions.ts";

export const metadata = { title: "Site" };

const WHEN = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

/** A query value, or undefined if it is missing, repeated or too long. */
function one(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" && value.length <= 200 ? value : undefined;
}

export default async function SitePage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly siteId: string }>;
  readonly searchParams: Promise<
    Readonly<Record<string, string | string[] | undefined>>
  >;
}) {
  const gate = await requireMember();
  if (!gate.ok) return <Problem failure={gate.failure} retry={gate.path} />;
  const { siteId } = await params;
  if (!isUuid(siteId)) notFound();
  const query = await searchParams;
  const services = await teamServices();
  const found = await services.getSite(siteId);
  if (!found.ok) {
    const { failure } = found;
    if (failure.kind === "problem" && failure.problem.code === "site.not_found")
      notFound();
    return (
      <Problem failure={await shown(failure, gate.path)} retry={gate.path} />
    );
  }
  const site = found.data;
  const owner = await services.getClient(site.client_id);
  if (!owner.ok) {
    return (
      <Problem
        failure={await shown(owner.failure, gate.path)}
        retry={gate.path}
      />
    );
  }
  const client = owner.data;
  const version = site.current_version;
  const width = previewWidth(one(query.width));
  const pages = version === null ? [] : previewPages(version.site_file);
  const { page, found: named } = previewPage(pages, one(query.page));
  const here = sitePreviewHref(siteId, page?.slug ?? "", width.pixels);

  return (
    <section aria-labelledby="site-title">
      <p className={styles.crumb}>
        <Link href={`/clients/${client.id}`}>{client.name}</Link>
      </p>
      <h1 id="site-title">{site.name}</h1>
      <LiveVersion
        siteId={siteId}
        versionId={version?.id ?? null}
        number={version?.number ?? null}
        className={styles.live}
      />
      <noscript>
        <p className={styles.note}>
          Without JavaScript the preview doesn&apos;t update itself: reload the
          page to see a newer version.
        </p>
      </noscript>

      {version === null || page === undefined ? (
        <p>
          No version yet. Save one from a site file below to see the preview.
        </p>
      ) : (
        <section aria-labelledby="preview-title" className={styles.section}>
          <h2 id="preview-title">Preview</h2>
          <p>
            {`Version ${String(version.number)}, saved ${WHEN.format(new Date(version.saved_at))} UTC${version.saved_by === gate.member.user_id ? " by you" : ""}.`}{" "}
            <a href={here}>Check for a newer version</a>
          </p>
          {named ? null : (
            <p role="status">
              That page isn&apos;t in this version, so the preview shows the
              home page.
            </p>
          )}
          <p className={styles.label} id="pages-label">
            Page
          </p>
          <nav aria-labelledby="pages-label">
            <ul className={styles.switcher}>
              {pages.map((candidate) => (
                <li key={candidate.slug}>
                  <a
                    href={sitePreviewHref(siteId, candidate.slug, width.pixels)}
                    className={styles.choice}
                    aria-current={
                      candidate.slug === page.slug ? "page" : undefined
                    }
                  >
                    {candidate.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <p className={styles.label} id="widths-label">
            Width
          </p>
          <nav aria-labelledby="widths-label">
            <ul className={styles.switcher}>
              {PREVIEW_WIDTHS.map((candidate) => (
                <li key={candidate.pixels}>
                  <a
                    href={sitePreviewHref(siteId, page.slug, candidate.pixels)}
                    className={styles.choice}
                    aria-current={
                      candidate.pixels === width.pixels ? "page" : undefined
                    }
                  >
                    {candidate.name} ({candidate.pixels})
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <div className={styles.box}>
            <iframe
              src={previewFrameHref(
                siteId,
                version.id,
                page.slug,
                width.pixels,
              )}
              title={`Preview of ${page.label}, ${width.name.toLowerCase()} width (${String(width.pixels)} pixels)`}
              sandbox={PREVIEW_SANDBOX}
              width={width.pixels}
              className={[styles.frame, width === PHONE ? styles.phone : ""]
                .join(" ")
                .trim()}
            />
          </div>
        </section>
      )}

      <section aria-labelledby="save-title" className={styles.section}>
        <h2 id="save-title">Save a version from a site file</h2>
        <p className={styles.note}>
          Until generation and editing arrive, a version can be saved from a
          site file on your computer.
        </p>
        {client.status === "archived" ? (
          <p>This site&apos;s client is archived: nothing can be saved.</p>
        ) : (
          <SiteVersionForm
            siteId={siteId}
            base={site.current_version_id}
            action={saveVersion}
          />
        )}
      </section>
    </section>
  );
}
