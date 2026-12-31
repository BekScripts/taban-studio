/**
 * `/sites/[siteId]`: a site's content editor, its preview and, until
 * generation arrives, the form that saves a site file from disk as its next
 * version.
 *
 * The editor works on one part of the site at a time (`?part=business`,
 * `?part=page:<slug>`, `?part=media`), with a form built from the site
 * file's schema (ADR 0029). The structure controls (#36) are parts too:
 * `?part=look`, `?part=action` and `?part=sections:<slug>`. Opening a page's
 * part shows that page in the preview. An unknown part is not found.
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
import { SiteEditorForm } from "../../../../components/site-editor/site-editor-form.tsx";
import { SiteVersionForm } from "../../../../components/site-version-form.tsx";
import { StructureForm } from "../../../../components/structure/structure-form.tsx";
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
import {
  openState,
  partFor,
  partsFor,
  siteFileOf,
} from "../../../../lib/site-editor/state.ts";
import {
  openStructure,
  structurePartFor,
  structureParts,
} from "../../../../lib/structure/state.ts";
import styles from "../sites.module.css";

import { saveContent, saveStructure, saveVersion } from "./actions.ts";

export const metadata = { title: "Site" };

const WHEN = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

/** The page a part shows, if it is one of the site's pages. */
function pageOfPart(key: string | undefined): string | undefined {
  if (key?.startsWith("page:")) return key.slice("page:".length);
  return key?.startsWith("sections:")
    ? key.slice("sections:".length)
    : undefined;
}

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
  const siteFile = version === null ? undefined : siteFileOf(version.site_file);
  const parts = siteFile === undefined ? [] : partsFor(siteFile);
  const structures = siteFile === undefined ? [] : structureParts(siteFile);
  const partKey = one(query.part);
  const part =
    siteFile === undefined || partKey === undefined
      ? undefined
      : partFor(siteFile, partKey);
  const structure =
    siteFile === undefined || partKey === undefined
      ? undefined
      : structurePartFor(siteFile, partKey);
  if (partKey !== undefined && part === undefined && structure === undefined)
    notFound();
  const chosen = part?.key ?? structure?.key;
  const pages = version === null ? [] : previewPages(version.site_file);
  const { page, found: named } = previewPage(
    pages,
    one(query.page) ?? pageOfPart(chosen),
  );
  const href = (slug: string, pixels: number, key = chosen) =>
    sitePreviewHref(siteId, slug, pixels, key);
  const here = href(page?.slug ?? "", width.pixels);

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

      {version === null || siteFile === undefined ? null : (
        <section aria-labelledby="edit-title" className={styles.section}>
          <h2 id="edit-title">Edit content</h2>
          <p className={styles.label} id="parts-label">
            Part
          </p>
          <nav aria-labelledby="parts-label">
            <ul className={styles.switcher}>
              {parts.map((candidate) => (
                <li key={candidate.key}>
                  <a
                    href={href(
                      pageOfPart(candidate.key) ?? page?.slug ?? "",
                      width.pixels,
                      candidate.key,
                    )}
                    className={styles.choice}
                    aria-current={
                      candidate.key === part?.key ? "page" : undefined
                    }
                  >
                    {candidate.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <p className={styles.label} id="structure-label">
            Structure
          </p>
          <nav aria-labelledby="structure-label">
            <ul className={styles.switcher}>
              {structures.map((candidate) => (
                <li key={candidate.key}>
                  <a
                    href={href(
                      pageOfPart(candidate.key) ?? page?.slug ?? "",
                      width.pixels,
                      candidate.key,
                    )}
                    className={styles.choice}
                    aria-current={
                      candidate.key === structure?.key ? "page" : undefined
                    }
                  >
                    {candidate.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <p className={styles.note}>
            Switching part or page leaves this form: save first.
          </p>
          {part === undefined && structure === undefined ? (
            <p>
              Choose a part to edit its words, photos and options, or its
              structure: the look, the main button, or a page&apos;s sections.
            </p>
          ) : client.status === "archived" ? (
            <p>This site&apos;s client is archived: nothing can be saved.</p>
          ) : structure !== undefined ? (
            <StructureForm
              key={structure.key}
              action={saveStructure}
              initial={openStructure(siteFile, structure, version.id)}
              siteId={siteId}
              newestHref={here}
              actionHref={href(page?.slug ?? "", width.pixels, "action")}
            />
          ) : part === undefined ? null : (
            <SiteEditorForm
              key={part.key}
              action={saveContent}
              initial={openState(siteFile, part, version.id)}
              siteId={siteId}
              newestHref={here}
            />
          )}
        </section>
      )}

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
                    href={href(candidate.slug, width.pixels)}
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
                    href={href(page.slug, candidate.pixels)}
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
