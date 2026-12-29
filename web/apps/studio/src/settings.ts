/**
 * The team app's settings: the only place that reads `process.env`.
 *
 * Every value stays on the Next.js server; none is sent to the browser, and
 * there is no `NEXT_PUBLIC_` variable. `instrumentation.ts` reads the settings
 * once at startup, so a missing or wrong value stops the server before the
 * first request. ESLint refuses `process.env` anywhere else.
 */
import "server-only";

export interface StudioSettings {
  /**
   * The Supabase project URL, bare: `https://<ref>.supabase.co`. On the home
   * server, the auth gateway's `.internal` name over plain http.
   */
  readonly supabaseUrl: string;
  /** The project's publishable key, sent as `apikey` to Supabase Auth. */
  readonly supabasePublishableKey: string;
  /** Where the Next.js server calls the API. */
  readonly apiUrl: string;
  /** The team app's own origin, as the browser sees it. */
  readonly origin: string;
  /** Whether this is `next dev`: the content security policy allows its tools. */
  readonly development: boolean;
}

type Env = Readonly<Record<string, string | undefined>>;

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * A service on the home server's private Docker networks, such as
 * `api.taban.internal`: the same rule as `INTERNAL_HOST_PATTERN` in the API's
 * `config.py`. `.internal` is reserved for private use and never delegated in
 * public DNS, and the networks never leave the server, so plain http is
 * allowed to it (ADR 0023), in a production build only.
 */
const INTERNAL = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+internal$/;

/**
 * Reads and checks the settings.
 *
 * @throws Error naming every missing or invalid variable, never its value.
 */
export function readSettings(env: Env): StudioSettings {
  const problems: string[] = [];
  // Only a server-side call may go to an internal name: the browser uses
  // STUDIO_ORIGIN, so it is https or loopback everywhere.
  const internal = env.NODE_ENV === "production";
  const supabaseUrl = bareUrl(env, "SUPABASE_URL", problems, internal);
  const apiUrl = httpUrl(env, "TABAN_API_URL", problems, internal);
  const origin = bareUrl(env, "STUDIO_ORIGIN", problems, false);
  const key = (env.SUPABASE_PUBLISHABLE_KEY ?? "").trim();
  if (key === "") problems.push("SUPABASE_PUBLISHABLE_KEY is not set");
  // Plain http to Supabase on loopback is the fake Supabase Auth, whose
  // accounts have published passwords: only a team app served on this machine
  // may use it. An internal name is the home server's own Supabase Auth.
  if (
    supabaseUrl.startsWith("http:") &&
    !INTERNAL.test(new URL(supabaseUrl).hostname) &&
    origin !== "" &&
    !LOOPBACK.has(new URL(origin).hostname)
  ) {
    problems.push(
      "SUPABASE_URL may use plain http only when STUDIO_ORIGIN is a loopback address",
    );
  }
  if (problems.length > 0) {
    throw new Error(
      `The team app's settings are wrong: ${problems.join("; ")}.`,
    );
  }
  return {
    supabaseUrl,
    supabasePublishableKey: key,
    apiUrl,
    origin,
    development: env.NODE_ENV === "development",
  };
}

let current: StudioSettings | undefined;

/** The settings for this process, read on first use. */
export function settings(): StudioSettings {
  current ??= readSettings(process.env);
  return current;
}

function httpUrl(
  env: Env,
  name: string,
  problems: string[],
  internal: boolean,
): string {
  const raw = (env[name] ?? "").trim();
  if (raw === "") {
    problems.push(`${name} is not set`);
    return "";
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    problems.push(`${name} is not a URL`);
    return "";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    problems.push(`${name} must be an http or https URL`);
    return "";
  }
  if (
    url.protocol === "http:" &&
    !LOOPBACK.has(url.hostname) &&
    !(internal && INTERNAL.test(url.hostname))
  ) {
    problems.push(
      `${name} must use https unless it is a loopback address` +
        (internal ? " or a name under .internal" : ""),
    );
    return "";
  }
  if (url.username !== "" || url.password !== "") {
    problems.push(`${name} must not hold a user name or password`);
    return "";
  }
  return raw.replace(/\/+$/, "");
}

/** An origin: scheme, host and port, with no path, query or fragment. */
function bareUrl(
  env: Env,
  name: string,
  problems: string[],
  internal: boolean,
): string {
  const value = httpUrl(env, name, problems, internal);
  if (value === "") return "";
  const url = new URL(value);
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "") {
    problems.push(
      `${name} must be a bare URL, with no path, query or fragment`,
    );
    return "";
  }
  return url.origin;
}
