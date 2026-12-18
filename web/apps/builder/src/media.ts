/**
 * The site's media, from the media folder to the output folder: finding each
 * file safely, writing images at several widths as WebP, copying videos as
 * they are, and the resolvers `renderPage` draws them through.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { extname, isAbsolute, join, relative, sep } from "node:path";

import { backgroundVideo } from "@solise/sections";
import type {
  MediaResolver,
  ResolvedCaptions,
  ResolvedImage,
  ResolvedVideo,
  VideoResolver,
} from "@solise/sections";
import type { MediaAsset, SiteFile } from "@solise/site-types";
import sharp from "sharp";

import { BuildError } from "./errors.ts";

/** The widths an image is written at, in pixels; never wider than its source. */
export const IMAGE_WIDTHS: readonly number[] = [480, 800, 1200, 1600];

/** WebP quality, 1 to 100. */
const QUALITY = 80;

/** How far a file's shape may be from the site file's width and height. */
const SHAPE_TOLERANCE = 0.01;

/** The folder inside the output that holds every media file. */
const MEDIA_FOLDER = "media";

/** One megabyte and one kilobyte, as file sizes are shown: 1,000,000 and 1,000 bytes. */
const MB = 1_000_000;
const KB = 1_000;

/**
 * The largest file of each kind a site may send (ADR 0015). A build over any
 * of them fails, naming the media and the file.
 *
 * - `backgroundVideo`: a cover hero's background video, which plays by
 *   itself after the page has loaded.
 * - `sectionVideo`: a video section's file or a gallery video, which loads
 *   only when the visitor presses play.
 * - `image`: each WebP file the build writes for an image, posters included,
 *   at every width: what a visitor downloads.
 * - `captions`: a WebVTT captions file.
 */
export const BUDGETS = {
  backgroundVideo: 4 * MB,
  sectionVideo: 8 * MB,
  image: 300 * KB,
  captions: 100 * KB,
} as const;

/** A size for a message: "4.6 MB", "312 KB". */
export function formatSize(bytes: number): string {
  return bytes >= MB
    ? `${(bytes / MB).toFixed(1)} MB`
    : `${String(Math.ceil(bytes / KB))} KB`;
}

function contentHash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex").slice(0, 8);
}

function find(site: SiteFile, id: string): MediaAsset {
  const asset = site.media?.find((candidate) => candidate.id === id);
  if (asset === undefined) {
    throw new BuildError(`The site file has no media with the id "${id}".`);
  }
  return asset;
}

/**
 * The media ids the pages use, found by rendering: resolvers that answer
 * from the site file alone and note every id they are asked for. Media no
 * visible section draws is never asked for, so never written.
 */
export interface MediaRecorder {
  readonly resolveMedia: MediaResolver;
  readonly resolveVideo: VideoResolver;
  /** The ids asked for so far, in order of first use. */
  readonly used: () => readonly string[];
}

/** A stand-in address for the first pass, whose output is thrown away. */
const NOT_YET = "about:blank";

export function recordMedia(site: SiteFile): MediaRecorder {
  const used = new Set<string>();
  return {
    resolveMedia(id) {
      const asset = find(site, id);
      if (asset.kind !== "image") {
        throw new BuildError(
          `Media "${id}" is used as an image but is a video.`,
        );
      }
      used.add(id);
      return {
        src: NOT_YET,
        width: asset.width,
        height: asset.height,
        alt: asset.alt,
      };
    },
    resolveVideo(id) {
      const asset = find(site, id);
      if (asset.kind !== "video") {
        throw new BuildError(
          `Media "${id}" is used as a video but is an image.`,
        );
      }
      used.add(id);
      return { src: NOT_YET, width: asset.width, height: asset.height };
    },
    used: () => [...used],
  };
}

/**
 * The file a media asset's storage key names, as a real path inside the
 * media folder.
 *
 * @throws BuildError naming the media id when the key is absolute, climbs
 *   out with `..`, leads out of the media folder through a symlink, or
 *   names no file.
 */
export async function locateMedia(
  mediaDir: string,
  asset: MediaAsset,
  key: string = asset.storage_key,
): Promise<string> {
  const refuse = (why: string): BuildError =>
    new BuildError(
      `Media "${asset.id}": the storage key ${JSON.stringify(key)} ${why}. Storage keys must stay inside the media folder.`,
    );
  if (isAbsolute(key) || /^[a-zA-Z]:/.test(key) || key.startsWith("\\")) {
    throw refuse("is an absolute path");
  }
  if (key.split(/[/\\]/).includes("..")) {
    throw refuse('climbs out of the folder with ".."');
  }

  let root: string;
  try {
    root = await realpath(mediaDir);
  } catch {
    throw new BuildError(`The media folder ${mediaDir} does not exist.`);
  }
  let file: string;
  try {
    file = await realpath(join(root, key));
  } catch {
    throw new BuildError(
      `Media "${asset.id}": no file at ${JSON.stringify(key)} in the media folder.`,
    );
  }
  const inside = relative(root, file);
  if (
    inside === "" ||
    inside.startsWith(`..${sep}`) ||
    inside === ".." ||
    isAbsolute(inside)
  ) {
    throw refuse("leads outside the folder through a link");
  }
  return file;
}

/** A file to write into the output folder, by its path inside it. */
export interface OutputFile {
  readonly path: string;
  readonly bytes: Uint8Array;
}

interface Prepared {
  readonly images: ReadonlyMap<string, ResolvedImage>;
  readonly videos: ReadonlyMap<string, ResolvedVideo>;
  readonly files: readonly OutputFile[];
}

/**
 * An image at each of `IMAGE_WIDTHS` up to its own width, as WebP: turned
 * the way its EXIF orientation says, with all metadata (GPS included)
 * stripped. Each file's name carries a hash of its bytes.
 */
async function prepareImage(
  asset: Extract<MediaAsset, { kind: "image" }>,
  file: string,
): Promise<{ readonly image: ResolvedImage; readonly files: OutputFile[] }> {
  let source: { width: number; height: number };
  try {
    const metadata = await sharp(file).metadata();
    const turned = (metadata.orientation ?? 1) >= 5;
    source = turned
      ? { width: metadata.height, height: metadata.width }
      : { width: metadata.width, height: metadata.height };
  } catch {
    throw new BuildError(
      `Media "${asset.id}": ${JSON.stringify(asset.storage_key)} is not an image this build can read.`,
    );
  }

  const declared = asset.width / asset.height;
  const actual = source.width / source.height;
  if (Math.abs(actual - declared) / declared > SHAPE_TOLERANCE) {
    throw new BuildError(
      `Media "${asset.id}": the file is ${String(source.width)}×${String(source.height)}, but the site file says ${String(asset.width)}×${String(asset.height)}. Correct the site file's width and height.`,
    );
  }

  const largest = Math.min(source.width, Math.max(...IMAGE_WIDTHS));
  const widths = [...IMAGE_WIDTHS.filter((width) => width < largest), largest];
  const files: OutputFile[] = [];
  const variants: { url: string; width: number; height: number }[] = [];
  for (const width of widths) {
    const { data, info } = await sharp(file)
      .rotate()
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: QUALITY })
      .toBuffer({ resolveWithObject: true });
    const name = `${asset.id}-${String(info.width)}-${contentHash(data)}.webp`;
    if (data.byteLength > BUDGETS.image) {
      throw new BuildError(
        `Media "${asset.id}": the ${String(info.width)}px image written from ${JSON.stringify(asset.storage_key)} is ${formatSize(data.byteLength)}; an image may be at most ${formatSize(BUDGETS.image)} at each width. Use a smaller or simpler picture.`,
      );
    }
    files.push({ path: `${MEDIA_FOLDER}/${name}`, bytes: data });
    variants.push({
      url: `/${MEDIA_FOLDER}/${name}`,
      width: info.width,
      height: info.height,
    });
  }
  const last = variants.at(-1);
  if (last === undefined) {
    throw new BuildError(`Media "${asset.id}": the image has no width.`);
  }
  const image: ResolvedImage = {
    src: last.url,
    width: last.width,
    height: last.height,
    alt: asset.alt,
    ...(variants.length > 1 && {
      srcSet: variants
        .map((variant) => `${variant.url} ${String(variant.width)}w`)
        .join(", "),
    }),
  };
  return { image, files };
}

/**
 * A video's WebVTT captions, copied under a hashed name, after checking it
 * is a WebVTT file within its budget.
 */
async function prepareCaptions(
  asset: Extract<MediaAsset, { kind: "video" }>,
  mediaDir: string,
): Promise<{
  readonly captions: ResolvedCaptions;
  readonly file: OutputFile;
} | null> {
  const { captions } = asset;
  if (captions == null) return null;
  const bytes = await readFile(
    await locateMedia(mediaDir, asset, captions.storage_key),
  );
  if (bytes.byteLength > BUDGETS.captions) {
    throw new BuildError(
      `Media "${asset.id}": the captions file ${JSON.stringify(captions.storage_key)} is ${formatSize(bytes.byteLength)}; a captions file may be at most ${formatSize(BUDGETS.captions)}.`,
    );
  }
  const text = new TextDecoder().decode(bytes).replace(/^\uFEFF/, "");
  if (!/^WEBVTT(?:[ \t\r\n]|$)/.test(text)) {
    throw new BuildError(
      `Media "${asset.id}": the captions file ${JSON.stringify(captions.storage_key)} is not WebVTT: it must begin with "WEBVTT".`,
    );
  }
  const name = `${asset.id}-captions-${contentHash(bytes)}.vtt`;
  return {
    captions: {
      src: `/${MEDIA_FOLDER}/${name}`,
      language: captions.language,
      label: captions.label,
    },
    file: { path: `${MEDIA_FOLDER}/${name}`, bytes },
  };
}

/**
 * A video, copied byte for byte under a hashed name, after checking it is
 * within its budget: a background video's, or a section video's. Its width
 * and height are the site file's: reading them from the file is task 2.5's
 * work.
 */
async function prepareVideo(
  asset: Extract<MediaAsset, { kind: "video" }>,
  file: string,
  background: boolean,
): Promise<{ readonly video: ResolvedVideo; readonly file: OutputFile }> {
  const bytes = await readFile(file);
  const budget = background ? BUDGETS.backgroundVideo : BUDGETS.sectionVideo;
  if (bytes.byteLength > budget) {
    throw new BuildError(
      `Media "${asset.id}": ${JSON.stringify(asset.storage_key)} is ${formatSize(bytes.byteLength)}; ${background ? "a background video" : "a section or gallery video"} may be at most ${formatSize(budget)}.`,
    );
  }
  const extension = extname(asset.storage_key).toLowerCase();
  if (!/^\.[a-z0-9]+$/.test(extension)) {
    throw new BuildError(
      `Media "${asset.id}": the video ${JSON.stringify(asset.storage_key)} has no file extension.`,
    );
  }
  const name = `${asset.id}-${contentHash(bytes)}${extension}`;
  return {
    video: {
      src: `/${MEDIA_FOLDER}/${name}`,
      width: asset.width,
      height: asset.height,
    },
    file: { path: `${MEDIA_FOLDER}/${name}`, bytes },
  };
}

/**
 * Prepares the media with the given ids, in that order: every file found
 * safely inside the media folder, images written at several widths, videos
 * copied.
 */
export async function prepareMedia(
  site: SiteFile,
  mediaDir: string,
  ids: readonly string[],
): Promise<Prepared> {
  const images = new Map<string, ResolvedImage>();
  const videos = new Map<string, ResolvedVideo>();
  const files: OutputFile[] = [];
  // A video that is a page's background video meets the stricter budget,
  // wherever else it is used.
  const backgrounds = new Set(
    site.pages.flatMap((page) => backgroundVideo(site, page)?.id ?? []),
  );
  for (const id of ids) {
    const asset = find(site, id);
    const file = await locateMedia(mediaDir, asset);
    if (asset.kind === "image") {
      const prepared = await prepareImage(asset, file);
      images.set(id, prepared.image);
      files.push(...prepared.files);
    } else {
      const prepared = await prepareVideo(asset, file, backgrounds.has(id));
      const captions = await prepareCaptions(asset, mediaDir);
      videos.set(
        id,
        captions === null
          ? prepared.video
          : { ...prepared.video, captions: captions.captions },
      );
      files.push(prepared.file);
      if (captions !== null) files.push(captions.file);
    }
  }
  return { images, videos, files };
}

/** The resolvers for the real render: lookups into the prepared media. */
export function resolvers(prepared: Prepared): {
  readonly resolveMedia: MediaResolver;
  readonly resolveVideo: VideoResolver;
} {
  const missing = (id: string): BuildError =>
    new BuildError(`Media "${id}" was not prepared for this build.`);
  return {
    resolveMedia(id) {
      const image = prepared.images.get(id);
      if (image === undefined) throw missing(id);
      return image;
    },
    resolveVideo(id) {
      const video = prepared.videos.get(id);
      if (video === undefined) throw missing(id);
      return video;
    },
  };
}

/** Writes the files under a folder, creating the folders they need. */
export async function writeFiles(
  folder: string,
  files: readonly OutputFile[],
): Promise<void> {
  for (const file of files) {
    const target = join(folder, file.path);
    await mkdir(join(target, ".."), { recursive: true });
    await writeFile(target, file.bytes);
  }
}
