/**
 * When the preview's live-update widget asks whether a newer version was
 * saved. Pure, so the timing is tested with fake timers; the widget
 * (`components/live-version.tsx`) supplies the asking and the browser.
 *
 * - Every 5 seconds while the page is visible; nothing while it is hidden,
 *   and one question as soon as it is visible again.
 * - After a failure, twice as long each time, up to a minute; back to 5
 *   seconds after an answer.
 * - Never again once the session has ended: the page says to reload.
 */

/** How often to ask while all is well. */
export const POLL_MS = 5_000;
/** The longest wait after failures. */
export const MAX_WAIT_MS = 60_000;

/** What one question learned. */
export type Answer = "same" | "newer" | "failed" | "signed-out";

export interface PollerOptions {
  /** Asks the team app once. Never throws. */
  readonly ask: () => Promise<Answer>;
  /** A newer version was saved: show it. */
  readonly onNewer: () => void;
  /** The session ended: no more questions. */
  readonly onStopped: () => void;
  /** Whether the page can be seen. */
  readonly isVisible: () => boolean;
}

export interface Poller {
  readonly start: () => void;
  /** Call on every `visibilitychange`. */
  readonly visibilityChanged: () => void;
  readonly stop: () => void;
}

export function createPoller(options: PollerOptions): Poller {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wait = POLL_MS;
  // `stop()` can run while a question is out: read the flag afresh after it.
  const state = { asking: false, stopped: false };
  const stoppedMeanwhile = (): boolean => state.stopped;

  const clear = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const schedule = (): void => {
    clear();
    if (!state.stopped) timer = setTimeout(() => void tick(), wait);
  };
  async function tick(): Promise<void> {
    timer = undefined;
    // Hidden: wait for the page to be seen again.
    if (state.stopped || state.asking || !options.isVisible()) return;
    state.asking = true;
    const answer = await options.ask();
    state.asking = false;
    if (stoppedMeanwhile()) return;
    switch (answer) {
      case "signed-out":
        state.stopped = true;
        options.onStopped();
        return;
      case "failed":
        wait = Math.min(wait * 2, MAX_WAIT_MS);
        break;
      case "newer":
        options.onNewer();
        wait = POLL_MS;
        break;
      case "same":
        wait = POLL_MS;
        break;
    }
    schedule();
  }

  return {
    start: schedule,
    visibilityChanged: () => {
      if (state.stopped) return;
      if (!options.isVisible()) {
        clear();
      } else if (timer === undefined && !state.asking) {
        void tick();
      }
    },
    stop: () => {
      state.stopped = true;
      clear();
    },
  };
}

/**
 * Reads the team app's answer about the current version. A request the
 * proxy or the gate sent to sign in (or anywhere but the route itself) means
 * the session ended.
 *
 * @param shown The id of the version the page shows, or null before any.
 */
export function answerFrom(
  response: {
    readonly ok: boolean;
    readonly status: number;
    readonly redirected: boolean;
  },
  body: unknown,
  shown: string | null,
): Answer {
  if (response.redirected || response.status === 401) return "signed-out";
  if (!response.ok || typeof body !== "object" || body === null)
    return "failed";
  const id = "versionId" in body ? body.versionId : undefined;
  if (id !== null && typeof id !== "string") return "failed";
  return id === shown ? "same" : "newer";
}
