/**
 * `POST /auth/sign-in`: the login form posts here.
 *
 * Public. The proxy has already refused it unless it came from the team app's
 * own origin. On success the session cookies are set and the visitor goes to
 * the page they first asked for, if it is inside the app. On failure they go
 * back to the login page with a code saying why; never the email, never the
 * password.
 */
import type { NextRequest, NextResponse } from "next/server";

import { redirectTo, setCookies } from "../../../lib/http.ts";
import { safeNext } from "../../../lib/safe-next.ts";
import { signIn } from "../../../lib/session.ts";
import { settings } from "../../../settings.ts";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const form = await request.formData().catch(() => undefined);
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
