/**
 * `POST /auth/sign-in`: the login form posts here.
 *
 * Public. The proxy has already refused it unless it came from the team app's
 * own origin. On success the session cookies are set and the visitor goes to
 * the page they first asked for, if it is inside the app. On failure they go
 * back to the login page with a code saying why; never the email, never the
 * password.
 *
 * Input is bounded before anything else happens: a body over 16 KiB gets 413
 * without being parsed, and an email over 320 characters or a password over
 * 1,024 is answered as wrong credentials without asking Supabase.
 */
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { redirectTo, setCookies } from "../../../lib/http.ts";
import { safeNext } from "../../../lib/safe-next.ts";
import { signIn } from "../../../lib/session.ts";
import { settings } from "../../../settings.ts";

/** The largest sign-in form read. A real one is a few hundred bytes. */
const MAX_FORM_BYTES = 16 * 1024;
/** The longest an email address can be. */
const MAX_EMAIL = 320;
/** The longest password sent on to Supabase. */
const MAX_PASSWORD = 1024;

export async function POST(request: NextRequest): Promise<NextResponse> {
  const bytes = await readCapped(request, MAX_FORM_BYTES);
  if (bytes === undefined) {
    return new NextResponse("The sign-in form is too large.\n", {
      status: 413,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  const form = await new Request(request.url, {
    method: "POST",
    headers: { "Content-Type": request.headers.get("content-type") ?? "" },
    body: bytes,
  })
    .formData()
    .catch(() => undefined);
  const field = (name: string): string => {
    const value = form?.get(name);
    return typeof value === "string" ? value : "";
  };
  const next = safeNext(field("next"));
  const back = (error: string): NextResponse =>
    redirectTo(`/login?error=${error}&next=${encodeURIComponent(next)}`);
  const email = field("email").trim();
  const password = field("password");
  if (email === "" || password === "") return back("credentials");
  if (email.length > MAX_EMAIL || password.length > MAX_PASSWORD) {
    return back("credentials");
  }

  const result = await signIn(
    email,
    password,
    request.cookies.getAll(),
    settings(),
  );
  if (!result.ok) return back(result.error);
  const response = redirectTo(next);
  setCookies(response, result.writes);
  return response;
}

/**
 * Reads the body, or answers undefined once it passes `limit` bytes: by its
 * declared length before reading anything, and while reading otherwise.
 */
async function readCapped(
  request: NextRequest,
  limit: number,
): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > limit) return undefined;
  if (request.body === null) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}
