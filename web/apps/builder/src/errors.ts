/**
 * A build that stopped for a reason the person running it can fix: a bad
 * option, an invalid site file, a missing or unsafe media file. Its message
 * is written for them, and the command line prints it without a stack trace.
 */
export class BuildError extends Error {
  override readonly name = "BuildError";
}
