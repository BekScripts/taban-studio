import { describe, expect, it } from "vitest";

import { call, createServices, failureOf } from "./index";
import type { Failure, Problem, TokenSource } from "./index";

const ME = {
  user_id: "5b0e3c1d-7a2f-4e8b-9c6d-1f0a2b3c4d5e",
  email: "e2e-member@taban.example",
  role: "member",
};

function problem(code: string, status: number): Problem {
  return {
    title: "Problem",
    status,
    code: code as Problem["code"],
    detail: "A problem.",
    request_id: "3f9c2b7e8a1d4c60b5e2f71a9d0c4e18",
  };
}

function reply(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type":
        status < 400 ? "application/json" : "application/problem+json",
    },
  });
}

/** A fake fetch answering each request in turn, recording what it was sent. */
function api(...answers: (() => Response | Promise<Response>)[]): {
  fetch: (request: Request) => Promise<Response>;
  seen: Request[];
} {
  const seen: Request[] = [];
  return {
    seen,
    fetch: async (request) => {
      seen.push(request);
      const next = answers.shift();
      if (next === undefined) throw new Error("no more answers");
      return next();
    },
  };
}

function tokens(
  token = "token-1",
  refresh?: () => Promise<string | undefined>,
): TokenSource {
  let current: string | undefined = token;
  return {
    token: () => Promise.resolve(current),
    refresh:
      refresh === undefined
        ? undefined
        : async () => {
            current = await refresh();
            return current;
          },
  };
}

describe("failureOf", () => {
  it.each<[string, number, Failure["kind"]]>([
    ["auth.token_expired", 401, "session-expired"],
    ["auth.token_missing", 401, "sign-in"],
    ["auth.token_invalid", 401, "sign-in"],
    ["auth.not_team_member", 403, "not-on-team"],
    ["auth.unavailable", 503, "unavailable"],
    ["internal", 500, "internal"],
    ["request.invalid", 422, "problem"],
    ["request.not_found", 404, "problem"],
  ])("turns %s into %s", (code, status, kind) => {
    expect(failureOf(problem(code, status)).kind).toBe(kind);
  });

  it("keeps the request id of an internal error", () => {
    expect(failureOf(problem("internal", 500))).toEqual({
      kind: "internal",
      requestId: "3f9c2b7e8a1d4c60b5e2f71a9d0c4e18",
    });
  });

  it.each([undefined, "Bad Gateway", { message: "x" }, null])(
    "treats a body that is not a problem (%s) as the API not answering",
    (body) => {
      expect(failureOf(body)).toEqual({ kind: "api-unreachable" });
    },
  );
});

describe("createServices", () => {
  it("returns the signed-in member, sending the token", async () => {
    const { fetch, seen } = api(() => reply(ME, 200));
    const services = createServices({
      apiUrl: "http://api.test",
      tokens: tokens(),
      fetch,
    });

    const outcome = await services.getMe();

    expect(outcome).toEqual({ ok: true, data: ME });
    expect(seen[0]?.headers.get("Authorization")).toBe("Bearer token-1");
    expect(seen[0]?.url).toBe("http://api.test/v1/me");
  });

  it("never lets a request be cached", async () => {
    const { fetch, seen } = api(() => reply(ME, 200));

    await createServices({
      apiUrl: "http://api.test",
      tokens: tokens(),
      fetch,
    }).getMe();

    expect(seen[0]?.cache).toBe("no-store");
  });

  it("gives up at the deadline and reports the API as unreachable", async () => {
    const fetch = (request: Request): Promise<Response> =>
      new Promise((_, reject) => {
        request.signal.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      });
    const services = createServices({
      apiUrl: "http://api.test",
      tokens: tokens(),
      fetch,
      deadlineMs: 20,
    });

    const outcome = await services.getMe();

    expect(outcome).toEqual({
      ok: false,
      failure: { kind: "api-unreachable" },
    });
  });

  it("reports a refused connection as the API being unreachable", async () => {
    const { fetch } = api(() => Promise.reject(new TypeError("fetch failed")));

    const outcome = await createServices({
      apiUrl: "http://api.test",
      tokens: tokens(),
      fetch,
    }).getMe();

    expect(outcome).toEqual({
      ok: false,
      failure: { kind: "api-unreachable" },
    });
  });

  it("builds a separate client per request, so tokens never mix", async () => {
    const { fetch, seen } = api(
      () => reply(ME, 200),
      () => reply(ME, 200),
    );
    const alice = createServices({
      apiUrl: "http://api.test",
      tokens: tokens("alice"),
      fetch,
    });
    const bob = createServices({
      apiUrl: "http://api.test",
      tokens: tokens("bob"),
      fetch,
    });

    await alice.getMe();
    await bob.getMe();

    expect(seen.map((r) => r.headers.get("Authorization"))).toEqual([
      "Bearer alice",
      "Bearer bob",
    ]);
  });
});

describe("call, when the token has expired", () => {
  it("refreshes once and retries once where the session can be saved", async () => {
    let refreshes = 0;
    const { fetch, seen } = api(
      () => reply(problem("auth.token_expired", 401), 401),
      () => reply(ME, 200),
    );
    const source = tokens("old", () =>
      Promise.resolve(`new-${String(++refreshes)}`),
    );

    const outcome = await createServices({
      apiUrl: "http://api.test",
      tokens: source,
      fetch,
    }).getMe();

    expect(outcome.ok).toBe(true);
    expect(refreshes).toBe(1);
    expect(seen.map((r) => r.headers.get("Authorization"))).toEqual([
      "Bearer old",
      "Bearer new-1",
    ]);
  });

  it("does not loop when the retry is refused too", async () => {
    let refreshes = 0;
    const { fetch, seen } = api(
      () => reply(problem("auth.token_expired", 401), 401),
      () => reply(problem("auth.token_expired", 401), 401),
    );
    const source = tokens("old", () =>
      Promise.resolve(`new-${String(++refreshes)}`),
    );

    const outcome = await createServices({
      apiUrl: "http://api.test",
      tokens: source,
      fetch,
    }).getMe();

    expect(outcome).toEqual({
      ok: false,
      failure: { kind: "session-expired" },
    });
    expect(refreshes).toBe(1);
    expect(seen).toHaveLength(2);
  });

  it("sends the user to sign in when the refresh fails", async () => {
    const { fetch } = api(() => reply(problem("auth.token_expired", 401), 401));
    const source = tokens("old", () => Promise.reject(new Error("refused")));

    const outcome = await createServices({
      apiUrl: "http://api.test",
      tokens: source,
      fetch,
    }).getMe();

    expect(outcome).toEqual({ ok: false, failure: { kind: "sign-in" } });
  });

  it("hands the expiry back where the session cannot be saved", async () => {
    const outcome = await call(tokens("old"), () =>
      Promise.resolve({
        error: problem("auth.token_expired", 401),
        response: new Response(null, { status: 401 }),
      }),
    );

    expect(outcome).toEqual({
      ok: false,
      failure: { kind: "session-expired" },
    });
  });
});

describe("the client and intake calls", () => {
  const CLIENT_ID = "2fd9de60-b76c-4bfd-8952-f25bebdc7d05";
  const CLIENT = {
    id: CLIENT_ID,
    name: "Fernbrook Gutters",
    business_kind: "trade",
    contact_name: null,
    email: null,
    phone: null,
    notes: null,
    status: "lead",
    current_intake_version_id: null,
    created_at: "2026-12-29T09:00:00Z",
    updated_at: "2026-12-29T09:00:00Z",
  };

  it("lists the clients as a plain list", async () => {
    const { fetch, seen } = api(() => reply({ items: [CLIENT] }, 200));

    const outcome = await createServices({
      apiUrl: "http://api.test",
      tokens: tokens(),
      fetch,
    }).listClients();

    expect(outcome).toEqual({ ok: true, data: [CLIENT] });
    expect(seen[0]?.url).toBe("http://api.test/v1/clients");
  });

  it("sends a new client as JSON, and reads a client by its id", async () => {
    const { fetch, seen } = api(
      () => reply(CLIENT, 201),
      () => reply({ ...CLIENT, sites: [] }, 200),
    );
    const services = createServices({
      apiUrl: "http://api.test",
      tokens: tokens(),
      fetch,
    });

    await services.createClient({
      name: "Fernbrook Gutters",
      business_kind: "trade",
      status: "lead",
    });
    const found = await services.getClient(CLIENT_ID);

    expect(seen[0]?.method).toBe("POST");
    expect(await seen[0]?.json()).toEqual({
      name: "Fernbrook Gutters",
      business_kind: "trade",
      status: "lead",
    });
    expect(seen[1]?.url).toBe(`http://api.test/v1/clients/${CLIENT_ID}`);
    expect(found.ok).toBe(true);
  });

  it("reads and saves a client's intake at the client's own address", async () => {
    const detail = {
      client_id: CLIENT_ID,
      current: null,
      complete: false,
      missing: [],
      still_to_ask: [],
    };
    const { fetch, seen } = api(
      () => reply(detail, 200),
      () => reply(problem("intake.conflict", 409), 409),
    );
    const services = createServices({
      apiUrl: "http://api.test",
      tokens: tokens(),
      fetch,
    });

    const read = await services.getIntake(CLIENT_ID);
    const saved = await services.saveIntake(CLIENT_ID, {
      base_version_id: null,
      intake: { format_version: 1 },
    });

    expect(read).toEqual({ ok: true, data: detail });
    expect(seen.map((r) => `${r.method} ${r.url}`)).toEqual([
      `GET http://api.test/v1/clients/${CLIENT_ID}/intake`,
      `POST http://api.test/v1/clients/${CLIENT_ID}/intake/versions`,
    ]);
    expect(saved.ok ? undefined : saved.failure.kind).toBe("problem");
  });
});

describe("the site calls", () => {
  const CLIENT_ID = "2fd9de60-b76c-4bfd-8952-f25bebdc7d05";
  const SITE_ID = "8d1c5a7e-3b2f-4c69-a0d4-5e6f7a8b9c0d";
  const VERSION_ID = "c4b3a291-8f7e-4d6c-b5a4-93827160f5e4";
  const SITE = {
    id: SITE_ID,
    client_id: CLIENT_ID,
    name: "Main site",
    current_version_id: VERSION_ID,
    created_at: "2026-12-29T09:00:00Z",
    updated_at: "2026-12-29T09:00:00Z",
  };
  const VERSION = {
    id: VERSION_ID,
    site_id: SITE_ID,
    number: 2,
    schema_version: 2,
    note: null,
    saved_by: ME.user_id,
    saved_at: "2026-12-29T09:00:00Z",
    site_file: { schema_version: 2 },
  };

  it("creates a site for a client, and reads it with its current version", async () => {
    const { fetch, seen } = api(
      () => reply(SITE, 201),
      () => reply({ ...SITE, current_version: VERSION }, 200),
    );
    const services = createServices({
      apiUrl: "http://api.test",
      tokens: tokens(),
      fetch,
    });

    const created = await services.createSite(CLIENT_ID, { name: "Main site" });
    const found = await services.getSite(SITE_ID);

    expect(created).toEqual({ ok: true, data: SITE });
    expect(await seen[0]?.json()).toEqual({ name: "Main site" });
    expect(seen.map((r) => `${r.method} ${r.url}`)).toEqual([
      `POST http://api.test/v1/clients/${CLIENT_ID}/sites`,
      `GET http://api.test/v1/sites/${SITE_ID}`,
    ]);
    expect(found.ok ? found.data.current_version?.number : undefined).toBe(2);
  });

  it("reads one version, and saves a file on its base", async () => {
    const { fetch, seen } = api(
      () => reply(VERSION, 200),
      () => reply(problem("site_version.conflict", 409), 409),
    );
    const services = createServices({
      apiUrl: "http://api.test",
      tokens: tokens(),
      fetch,
    });

    const read = await services.getSiteVersion(SITE_ID, VERSION_ID);
    const saved = await services.saveSiteVersion(SITE_ID, {
      base_version_id: VERSION_ID,
      site_file: { schema_version: 2 },
    });

    expect(read).toEqual({ ok: true, data: VERSION });
    expect(seen.map((r) => `${r.method} ${r.url}`)).toEqual([
      `GET http://api.test/v1/sites/${SITE_ID}/versions/${VERSION_ID}`,
      `POST http://api.test/v1/sites/${SITE_ID}/versions`,
    ]);
    expect(await seen[1]?.json()).toEqual({
      base_version_id: VERSION_ID,
      site_file: { schema_version: 2 },
    });
    expect(saved.ok ? undefined : saved.failure).toMatchObject({
      kind: "problem",
      problem: { code: "site_version.conflict" },
    });
  });

  it("asks for the newest version alone, without its file", async () => {
    const summary = {
      id: VERSION.id,
      site_id: SITE_ID,
      number: 2,
      schema_version: 2,
      note: null,
      saved_by: ME.user_id,
      saved_at: VERSION.saved_at,
    };
    const { fetch, seen } = api(
      () => reply({ items: [summary], has_more: true }, 200),
      () => reply({ items: [], has_more: false }, 200),
    );
    const services = createServices({
      apiUrl: "http://api.test",
      tokens: tokens(),
      fetch,
    });

    const latest = await services.latestSiteVersion(SITE_ID);
    const none = await services.latestSiteVersion(SITE_ID);

    expect(seen[0]?.url).toBe(
      `http://api.test/v1/sites/${SITE_ID}/versions?limit=1`,
    );
    expect(latest).toEqual({ ok: true, data: summary });
    expect(none).toEqual({ ok: true, data: null });
  });
});

describe("the theme check", () => {
  it("posts the theme choice, and hands a refusal back as a problem", async () => {
    const answer = {
      theme: "clean",
      palette: null,
      palette_allowed: true,
      allowed_palettes: ["harbour"],
      primary: null,
    };
    const { fetch, seen } = api(
      () => reply(answer, 200),
      () => reply(problem("request.invalid", 422), 422),
    );
    const services = createServices({
      apiUrl: "http://api.test",
      tokens: tokens(),
      fetch,
    });

    const checked = await services.checkThemeContrast({ id: "clean" });
    const refused = await services.checkThemeContrast({
      id: "clean",
      primary_colour: "#fff",
    });

    expect(seen[0]?.method).toBe("POST");
    expect(seen[0]?.url).toBe("http://api.test/v1/themes/contrast");
    expect(await seen[0]?.json()).toEqual({ id: "clean" });
    expect(checked).toEqual({ ok: true, data: answer });
    expect(refused.ok ? undefined : refused.failure).toMatchObject({
      kind: "problem",
      problem: { code: "request.invalid" },
    });
  });
});
