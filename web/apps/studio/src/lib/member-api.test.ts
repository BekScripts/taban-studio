import { describe, expect, it, vi } from "vitest";

import type { Failure } from "@taban/services";

let answer: { ok: true; data: unknown } | { ok: false; failure: Failure } = {
  ok: true,
  data: { user_id: "u1", email: "e2e-member@taban.example", role: "member" },
};
const tokensSent: (string | undefined)[] = [];

vi.mock("../settings.ts", () => ({
  settings: () => ({ apiUrl: "http://api.test" }),
}));
vi.mock("@taban/services", () => ({
  createServices: (options: {
    tokens: { token: () => Promise<string | undefined> };
  }) => ({
    getMe: async () => {
      tokensSent.push(await options.tokens.token());
      return answer;
    },
  }),
}));

const { requireMemberApi } = await import("./member-api");

describe("requireMemberApi", () => {
  it("asks the API about the token the proxy forwarded", async () => {
    const gate = await requireMemberApi({ "x-taban-access-token": "t-1" });

    expect(gate.ok).toBe(true);
    expect(tokensSent.at(-1)).toBe("t-1");
  });

  it("never reads the session cookie, and asks nobody without the proxy's token", async () => {
    const before = tokensSent.length;
    const gate = await requireMemberApi({
      cookie: "__Host-taban-session=anything",
    });

    expect(gate).toEqual({ ok: false, reason: "signed-out" });
    expect(tokensSent).toHaveLength(before);
  });

  it.each<[Failure, string]>([
    [{ kind: "session-expired" }, "signed-out"],
    [{ kind: "sign-in" }, "signed-out"],
    [{ kind: "not-on-team" }, "signed-out"],
    [{ kind: "api-unreachable" }, "unavailable"],
    [{ kind: "internal", requestId: "r1" }, "unavailable"],
  ])("turns %j into %s", async (failure, reason) => {
    answer = { ok: false, failure };

    expect(await requireMemberApi({ "x-taban-access-token": "t-1" })).toEqual({
      ok: false,
      reason,
    });
  });
});
