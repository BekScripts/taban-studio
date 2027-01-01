/**
 * `/sites/[siteId]`: the site editor's workspace, in three regions: the parts
 * to choose from, the preview, and the inspector with the chosen part's form.
 * Until generation arrives, the parts end with the form that saves a site
 * file from disk as the next version. The regions come in that order in the
 * page at every width; the styles set them side by side or in one column.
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
import type { ReactNode } from "react";

import { Empty } from "../../../../components/empty.tsx";
import { LiveVersion } from "../../../../components/live-version.tsx";
import { Problem } from "../../../../components/problem.tsx";
import {
  PartLinks,
  PartPicker,
} from "../../../../components/site-editor/part-picker.tsx";
import { SiteEditorForm } from "../../../../components/site-editor/site-editor-form.tsx";
import { SiteVersionForm } from "../../../../components/site-version-form.tsx";
import { StructureForm } from "../../../../components/structure/structure-form.tsx";
import type { Handed } from "../../../../lib/answer.ts";
import { takeDrawing } from "../../../../lib/handed.ts";
import { PREVIEW_SANDBOX } from "../../../../lib/headers.ts";
import { isUuid } from "../../../../lib/ids.ts";
import { requireMember } from "../../../../lib/member.ts";
import { openedText } from "../../../../lib/opened.ts";
import {
  PHONE,
  PREVIEW_WIDTHS,
  previewPage,
  previewPages,
  previewWidth,
} from "../../../../lib/preview.ts";
import type { ShownFailure } from "../../../../lib/respond.ts";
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
import shared from "../../clients/clients.module.css";
import styles from "../sites.module.css";
import workspace from "../workspace.module.css";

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

/**
 * The page when its data couldn't be loaded: the one form that holds the
 * answer to this request's post, or the problem alone. Each form is the next
 * one's stand-in, so at most one is drawn: see `unloaded.tsx`.
 */
function AnswerOnly({
  siteId,
  postTo,
  handed,
  problem,
}: {
  readonly siteId: string;
  readonly postTo: string;
  readonly handed: Handed | undefined;
  readonly problem: ReactNode;
}) {
  const title = "Site";
  const newestHref = sitePreviewHref(siteId, "", PHONE.pixels);
  const structure = (
    <StructureForm
      action={saveStructure}
      initial={{ kept: false }}
      siteId={siteId}
      newestHref={newestHref}
      postTo={postTo}
      actionHref={sitePreviewHref(siteId, "", PHONE.pixels, "action")}
      handed={handed}
      unloaded={{ title, problem }}
    />
  );
  const content = (
    <SiteEditorForm
      action={saveContent}
      initial={{ kept: false }}
      siteId={siteId}
      newestHref={newestHref}
      postTo={postTo}
      handed={handed}
      unloaded={{ title, problem: structure }}
    />
  );
  return (
    <SiteVersionForm
      siteId={siteId}
      base={undefined}
      action={saveVersion}
      postTo={postTo}
      unloaded={{ title, problem: content }}
    />
  );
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
  const { siteId } = await params;
  const query = await searchParams;
  // Where a form posts with JavaScript off: this page as it was asked for, so
  // a page or part gone from the newest version can't change it between the
  // form and its answer.
  const asked = new URLSearchParams(
    ["page", "width", "part"].flatMap((name) => {
      const value = one(query[name]);
      return value === undefined ? [] : [[name, value]];
    }),
  );
  const postTo = `/sites/${siteId}?${asked.toString()}`;
  // What this request's action left for the form, if this is its answer.
  const handed = await takeDrawing({
    member: gate.ok ? gate.member.user_id : null,
    site: siteId,
    part: one(query.part),
  });
  const unloaded = (failure: ShownFailure) => {
    const problem = <Problem failure={failure} retry={gate.path} />;
    return isUuid(siteId) ? (
      <AnswerOnly
        siteId={siteId}
        postTo={postTo}
        handed={handed}
        problem={problem}
      />
    ) : (
      problem
    );
  };
  if (!gate.ok) return unloaded(gate.failure);
  if (!isUuid(siteId)) notFound();
  const services = await teamServices();
  const found = await services.getSite(siteId);
  if (!found.ok) {
    const { failure } = found;
    if (failure.kind === "problem" && failure.problem.code === "site.not_found")
      notFound();
    return unloaded(await shown(failure, gate.path));
  }
  const site = found.data;
  const owner = await services.getClient(site.client_id);
  if (!owner.ok) {
    return unloaded(await shown(owner.failure, gate.path));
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
  // One list for the column and for the picker, so they can't differ.
  const link = (candidate: {
    readonly key: string;
    readonly label: string;
  }) => ({
    key: candidate.key,
    label: candidate.label,
    href: href(
      pageOfPart(candidate.key) ?? page?.slug ?? "",
      width.pixels,
      candidate.key,
    ),
    current: candidate.key === chosen,
  });
  const groups = [
    { title: "Content", links: parts.map(link) },
    { title: "Structure", links: structures.map(link) },
  ];
  const archived = client.status === "archived";

  return (
    <section aria-labelledby="site-title" className={workspace.page}>
      <div className={workspace.head}>
        <nav aria-label="Breadcrumb">
          <ol className={shared.crumbs}>
            <li>
              <Link href="/clients">Clients</Link>
            </li>
            <li>
              <Link href={`/clients/${client.id}`}>{client.name}</Link>
            </li>
          </ol>
        </nav>
        <h1 id="site-title">{site.name}</h1>
        <div className={workspace.version}>
          {version === null ? null : (
            <p>
              {`Version ${String(version.number)}, saved ${WHEN.format(new Date(version.saved_at))} UTC${version.saved_by === gate.member.user_id ? " by you" : ""}.`}{" "}
              <a href={here}>Check for a newer version</a>
            </p>
          )}
          <LiveVersion
            siteId={siteId}
            versionId={version?.id ?? null}
            number={version?.number ?? null}
            className={styles.live}
          />
        </div>
        <noscript>
          <p className={styles.note}>
            Without JavaScript the preview doesn&apos;t update itself: reload
            the page to see a newer version.
          </p>
        </noscript>
      </div>

      <div className={workspace.workspace}>
        <div className={workspace.parts}>
          {siteFile === undefined ? null : (
            <nav aria-labelledby="parts-title">
              <h2 id="parts-title" className={styles.hidden}>
                Parts
              </h2>
              {/* The styles show one of these two, by the window's width. */}
              <PartLinks groups={groups} />
              <PartPicker groups={groups} />
            </nav>
          )}
          {archived ? (
            <details open={version === null} className={workspace.file}>
              <summary>Save a version from a site file</summary>
              <p>This site&apos;s client is archived: nothing can be saved.</p>
            </details>
          ) : (
            <SiteVersionForm
              siteId={siteId}
              base={site.current_version_id}
              action={saveVersion}
              className={workspace.file}
              postTo={postTo}
            />
          )}
        </div>

        <section aria-labelledby="preview-title" className={workspace.stage}>
          {siteFile === undefined ? null : (
            <a href="#inspector" className={workspace.skip}>
              Skip to the form
            </a>
          )}
          <h2 id="preview-title" className={styles.hidden}>
            Preview
          </h2>
          {version === null || page === undefined ? (
            <div className={workspace.empty}>
              <Empty words="No version yet. Save one from a site file to see the preview." />
            </div>
          ) : (
            <>
              <div className={workspace.choices}>
                {named ? null : (
                  <p role="status">
                    That page isn&apos;t in this version, so the preview shows
                    the home page.
                  </p>
                )}
                <div>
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
                </div>
                <div>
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
                              candidate.pixels === width.pixels
                                ? "page"
                                : undefined
                            }
                          >
                            {candidate.name} ({candidate.pixels})
                          </a>
                        </li>
                      ))}
                    </ul>
                  </nav>
                </div>
              </div>
              {/* Focusable, so the keyboard can scroll a wide frame sideways. */}
              <div
                className={styles.box}
                tabIndex={0}
                role="group"
                aria-labelledby="preview-title"
              >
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
            </>
          )}
        </section>

        {version === null || siteFile === undefined ? null : (
          <section
            id="inspector"
            tabIndex={-1}
            aria-labelledby="inspector-title"
            className={workspace.inspector}
          >
            {part === undefined && structure === undefined ? (
              <>
                <h2 id="inspector-title">Edit content</h2>
                <p>
                  Choose a part to edit its words, photos and options, or its
                  structure: the look, the main button, or a page&apos;s
                  sections.
                </p>
              </>
            ) : (
              <>
                <p className={workspace.kind}>
                  {structure === undefined ? "Edit content" : "Structure"}
                </p>
                <h2 id="inspector-title">{part?.label ?? structure?.label}</h2>
                {archived ? (
                  <p>
                    This site&apos;s client is archived: nothing can be saved.
                  </p>
                ) : (
                  <p className={styles.note}>
                    Switching part or page leaves this form: save first.
                  </p>
                )}
              </>
            )}
            {archived ? null : structure !== undefined ? (
              <StructureForm
                key={structure.key}
                action={saveStructure}
                initial={openStructure(siteFile, structure, version.id)}
                handed={handed}
                opened={openedText(
                  { siteId, versionId: version.id, part: structure.key },
                  siteFile,
                )}
                siteId={siteId}
                newestHref={here}
                postTo={postTo}
                actionHref={href(page?.slug ?? "", width.pixels, "action")}
              />
            ) : part === undefined ? null : (
              <SiteEditorForm
                key={part.key}
                action={saveContent}
                initial={openState(siteFile, part, version.id)}
                handed={handed}
                opened={openedText(
                  { siteId, versionId: version.id, part: part.key },
                  siteFile,
                )}
                siteId={siteId}
                newestHref={here}
                postTo={postTo}
              />
            )}
          </section>
        )}
      </div>
    </section>
  );
}
