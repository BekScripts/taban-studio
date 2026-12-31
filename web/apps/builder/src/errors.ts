/**
 * What kind of problem stopped a build. The build report (`--report`) carries
 * it, so a program running the builder never parses the message.
 *
 * - `arguments`: an option is missing or makes no sense, or the output
 *   folder is not empty.
 * - `environment`: something the builder itself needs is missing (`uv`, a
 *   font file).
 * - `site_file.invalid`: the Python parser refused the site file.
 * - `placeholder`: a publish build met a placeholder.
 * - `media.missing`: a media file the pages use is not in the media folder.
 * - `media.unsafe_key`: a storage key leads outside the media folder.
 * - `media.invalid`: a media file is not what the site file says it is: the
 *   wrong kind, the wrong shape, unreadable, over its budget, or a video
 *   with no extension, or captions that are not WebVTT.
 * - `link.broken`: an address on a page leads to no file the build writes,
 *   or to no `id` on its page, or leaves the site other than by `https:`,
 *   `tel:` or `mailto:` (`checkLinks`). It refuses a publish build; a
 *   preview lists it as a note.
 * - `build`: anything else the person running the build can fix.
 * - `internal`: an error the builder did not expect, which is a bug. Only
 *   the build report carries it: a `BuildError` never does.
 */
export type BuildReasonCode =
  | "arguments"
  | "environment"
  | "site_file.invalid"
  | "placeholder"
  | "media.missing"
  | "media.unsafe_key"
  | "media.invalid"
  | "link.broken"
  | "build"
  | "internal";

/** One reason a build stopped. */
export interface BuildReason {
  readonly code: BuildReasonCode;
  /** Written for the person running the build. */
  readonly message: string;
  /** Where in the site file, such as `business.service_areas[2]`. */
  readonly location?: string;
  /** The media id the reason is about. */
  readonly media?: string;
}

/**
 * A build that stopped for a reason the person running it can fix: a bad
 * option, an invalid site file, a missing or unsafe media file. Its message
 * is written for them, and the command line prints it without a stack trace.
 *
 * It carries one reason, or several when the build found more than one
 * problem of the same kind (every missing media file, for instance).
 */
export class BuildError extends Error {
  override readonly name = "BuildError";
  readonly reasons: readonly BuildReason[];

  constructor(
    message: string,
    detail: Omit<BuildReason, "message"> | readonly BuildReason[] = {
      code: "build",
    },
  ) {
    super(message);
    this.reasons = "code" in detail ? [{ ...detail, message }] : detail;
  }
}
