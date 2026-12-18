/**
 * Runs once when the Next.js server starts: reads the settings, so a missing
 * or wrong value stops the server before it answers anyone.
 */
export async function register(): Promise<void> {
  const { settings } = await import("./settings.ts");
  settings();
}
