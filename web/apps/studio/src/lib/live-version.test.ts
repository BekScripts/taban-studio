import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { answerFrom, createPoller, MAX_WAIT_MS, POLL_MS } from "./live-version";
import type { Answer } from "./live-version";

describe("the poller", () => {
  let visible = true;
  let answers: Answer[] = [];
  let asked = 0;
  let newer = 0;
  let stopped = 0;

  beforeEach(() => {
    vi.useFakeTimers();
    visible = true;
    answers = [];
    asked = 0;
    newer = 0;
    stopped = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function poller() {
    return createPoller({
      ask: () => {
        asked += 1;
        return Promise.resolve(answers.shift() ?? "same");
      },
      onNewer: () => {
        newer += 1;
      },
      onStopped: () => {
        stopped += 1;
      },
      isVisible: () => visible,
    });
  }

  it("asks every 5 seconds, and shows a newer version when there is one", async () => {
    const polling = poller();
    answers = ["same", "newer", "same"];
    polling.start();

    await vi.advanceTimersByTimeAsync(POLL_MS - 1);
    expect(asked).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(asked).toBe(1);
    await vi.advanceTimersByTimeAsync(2 * POLL_MS);
    expect([asked, newer]).toEqual([3, 1]);
    polling.stop();
  });

  it("asks nothing while hidden, and at once when seen again", async () => {
    const polling = poller();
    polling.start();
    visible = false;
    polling.visibilityChanged();

    await vi.advanceTimersByTimeAsync(10 * POLL_MS);
    expect(asked).toBe(0);
    visible = true;
    polling.visibilityChanged();
    await vi.advanceTimersByTimeAsync(0);
    expect(asked).toBe(1);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(asked).toBe(2);
    polling.stop();
  });

  it("waits twice as long after each failure, up to a minute, and 5 seconds again after an answer", async () => {
    const polling = poller();
    answers = ["failed", "failed", "failed", "failed", "failed", "same"];
    polling.start();
    const waits: number[] = [];
    for (let question = 1; question <= 7; question++) {
      let waited = 0;
      while (asked < question) {
        await vi.advanceTimersByTimeAsync(1_000);
        waited += 1_000;
      }
      waits.push(waited);
    }

    expect(waits).toEqual([5, 10, 20, 40, 60, 60, 5].map((s) => s * 1_000));
    expect(MAX_WAIT_MS).toBe(60_000);
    polling.stop();
  });

  it("stops for good once the session has ended", async () => {
    const polling = poller();
    answers = ["signed-out"];
    polling.start();

    await vi.advanceTimersByTimeAsync(POLL_MS);
    visible = true;
    polling.visibilityChanged();
    await vi.advanceTimersByTimeAsync(10 * POLL_MS);
    expect([asked, stopped]).toEqual([1, 1]);
  });

  it("asks nothing more after stop(), even with a question out", async () => {
    let answer: (value: Answer) => void = () => undefined;
    const polling = createPoller({
      ask: () => {
        asked += 1;
        return new Promise((resolve) => (answer = resolve));
      },
      onNewer: () => (newer += 1),
      onStopped: () => (stopped += 1),
      isVisible: () => true,
    });
    polling.start();
    await vi.advanceTimersByTimeAsync(POLL_MS);
    polling.stop();
    answer("newer");
    await vi.advanceTimersByTimeAsync(10 * POLL_MS);

    expect([asked, newer]).toEqual([1, 0]);
  });
});

describe("answerFrom", () => {
  const ok = { ok: true, status: 200, redirected: false };

  it.each<[unknown, string | null, Answer]>([
    [{ versionId: "v1", number: 1 }, "v1", "same"],
    [{ versionId: "v2", number: 2 }, "v1", "newer"],
    [{ versionId: "v1", number: 1 }, null, "newer"],
    [{ versionId: null, number: null }, null, "same"],
    [{ versionId: 3 }, "v1", "failed"],
    [{}, "v1", "failed"],
    [null, "v1", "failed"],
  ])("reads %j against %j as %s", (body, shown, answer) => {
    expect(answerFrom(ok, body, shown)).toBe(answer);
  });

  it("takes a redirect, to sign in or anywhere, or a 401 as the session's end", () => {
    expect(answerFrom({ ...ok, redirected: true }, null, "v1")).toBe(
      "signed-out",
    );
    expect(
      answerFrom({ ok: false, status: 401, redirected: false }, {}, "v1"),
    ).toBe("signed-out");
  });

  it("takes any other refusal as a failure to try again later", () => {
    for (const status of [404, 500, 503]) {
      expect(
        answerFrom({ ok: false, status, redirected: false }, {}, "v1"),
      ).toBe("failed");
    }
  });
});
