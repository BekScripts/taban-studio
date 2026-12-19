/**
 * `POST /auth/sign-out`: the sign-out button posts here.
 *
 * Revokes this device's session at Supabase if it can be reached, deletes the
 * session cookies by name, and asks the browser to drop its cache of the
 * app's pages, so the back button shows nothing protected. Only `"cache"`:
 * `"cookies"` would clear every cookie of the whole site, which on localhost
 * is every local app on the machine.
 */
import type { NextRequest, NextResponse } from "next/server";

import { redirectTo, setCookies } from "../../../lib/http.ts";
import { signOut } from "../../../lib/session.ts";
import { settings } from "../../../settings.ts";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const writes = await signOut(request.cookies.getAll(), settings());
  const response = redirectTo("/login?signed-out=1");
  setCookies(response, writes);
  response.headers.set("Clear-Site-Data", '"cache"');
  return response;
}
