import { describe, expect, it } from "vitest";

import { readSettings } from "./settings";

const GOOD = {
  SUPABASE_URL: "https://abc.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_example",
  TABAN_API_URL: "https://api.taban.example/",
  STUDIO_ORIGIN: "https://studio.taban.example",
};

describe("readSettings", () => {
  it("reads every setting, trimming the API URL's trailing slash", () => {
    expect(readSettings(GOOD)).toEqual({
      supabaseUrl: "https://abc.supabase.co",
      supabasePublishableKey: "sb_publishable_example",
      apiUrl: "https://api.taban.example",
      origin: "https://studio.taban.example",
      development: false,
    });
  });

  it("allows http on loopback, for local work", () => {
    const local = readSettings({
      ...GOOD,
      SUPABASE_URL: "http://127.0.0.1:54321",
      TABAN_API_URL: "http://127.0.0.1:8000",
      STUDIO_ORIGIN: "http://127.0.0.1:3000",
    });

    expect(local.origin).toBe("http://127.0.0.1:3000");
  });

  it("allows a hosted team app to reach its API on loopback", () => {
    const hosted = readSettings({
      ...GOOD,
      TABAN_API_URL: "http://127.0.0.1:8000",
    });

    expect(hosted.apiUrl).toBe("http://127.0.0.1:8000");
  });

  describe("on the home server", () => {
    const SERVER = {
      ...GOOD,
      NODE_ENV: "production",
      SUPABASE_URL: "http://auth-gateway.taban.internal:8080",
      TABAN_API_URL: "http://api.taban.internal:8000",
    };

    it("reaches Supabase Auth and the API by internal names over http", () => {
      const server = readSettings(SERVER);

      expect(server.supabaseUrl).toBe(
        "http://auth-gateway.taban.internal:8080",
      );
      expect(server.apiUrl).toBe("http://api.taban.internal:8000");
    });

    it.each(["SUPABASE_URL", "TABAN_API_URL"])(
      "refuses an internal %s outside production",
      (name) => {
        const env = { ...GOOD, [name]: "http://service.taban.internal:8000" };

        expect(() => readSettings(env)).toThrow(
          `${name} must use https unless it is a loopback address`,
        );
      },
    );

    it.each([
      "http://api",
      "http://api.taban",
      "http://internal",
      "http://api.internal.example",
      "http://10.0.0.5:8000",
      "http://172.18.0.2:8000",
    ])("refuses plain http to %s", (value) => {
      expect(() => readSettings({ ...SERVER, TABAN_API_URL: value })).toThrow(
        "TABAN_API_URL must use https unless it is a loopback address or a name under .internal",
      );
    });

    it("never lets the browser's own origin be an internal name", () => {
      const env = { ...SERVER, STUDIO_ORIGIN: "http://studio.taban.internal" };

      expect(() => readSettings(env)).toThrow("STUDIO_ORIGIN must use https");
    });

    it("still refuses the fake Supabase Auth behind a real origin", () => {
      const env = { ...SERVER, SUPABASE_URL: "http://127.0.0.1:54321" };

      expect(() => readSettings(env)).toThrow(
        "SUPABASE_URL may use plain http only when STUDIO_ORIGIN is a loopback address",
      );
    });
  });

  it("names every missing setting at once, and no value", () => {
    expect(() => readSettings({})).toThrow(
      "SUPABASE_URL is not set; TABAN_API_URL is not set; STUDIO_ORIGIN is not set; " +
        "SUPABASE_PUBLISHABLE_KEY is not set",
    );
  });

  it.each([
    [
      "SUPABASE_URL",
      "http://abc.supabase.co",
      "must use https unless it is a loopback address",
    ],
    [
      "SUPABASE_URL",
      "http://127.0.0.1:54321",
      "may use plain http only when STUDIO_ORIGIN is a loopback address",
    ],
    ["SUPABASE_URL", "https://abc.supabase.co/auth/v1", "must be a bare URL"],
    [
      "SUPABASE_URL",
      "https://user:pw@abc.supabase.co",
      "must not hold a user name or password",
    ],
    ["STUDIO_ORIGIN", "https://studio.example/app", "must be a bare URL"],
    ["STUDIO_ORIGIN", "ftp://studio.example", "must be an http or https URL"],
    ["TABAN_API_URL", "not a url", "is not a URL"],
  ])("refuses %s=%s", (name, value, complaint) => {
    let thrown = "";
    try {
      readSettings({ ...GOOD, [name]: value });
    } catch (error) {
      thrown = String(error);
    }

    expect(thrown).toContain(`${name} ${complaint}`);
    expect(thrown).not.toContain(value);
  });
});
