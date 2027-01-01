/**
 * Hands an answer's drawing from a server action to the page drawn in the
 * same request, with JavaScript off (#140, `answer.ts`).
 *
 * **It rests on something Next.js doesn't promise**: that `await headers()`
 * is one and the same object in an action and in the page drawn after it, and
 * another object in every other request. That holds in Next.js 16.5.3, and has
 * to be checked again on every upgrade. The test that must fail first is "gives
 * each of a hundred posts at once its own answer, and a plain visit none" in
 * `server.test.ts`.
 *
 * So nothing here trusts it. If it stopped holding, a drawing must be lost,
 * never shown to someone else:
 *
 * - An entry holds the drawing and whose it is, and nothing else: no token,
 *   cookie or session value.
 * - The page must match it on the member, the site and the part, by its own
 *   membership check and its own address. The form then matches the version
 *   (`shownFor`), which only the form's answer knows.
 * - It can be taken once. Reading it deletes it, matched or not.
 * - Only a page drawn for a form's post looks for one.
 */
import "server-only";

import { headers } from "next/headers";

import type { Drawing, Handed } from "./answer.ts";

/** Whose drawing it is. */
interface Owner {
  /**
   * The member's user id from `requireMember()`, or null if it couldn't be
   * asked because the API is down. Null matches only a page that couldn't ask
   * either.
   */
  readonly member: string | null;
  readonly site: string;
  readonly part: string | undefined;
}

interface Entry extends Owner {
  readonly base: string;
  readonly drawing: Drawing;
}

/** By request, so an entry goes when its request does. */
const waiting = new WeakMap<object, Entry>();

/** Leaves a drawing for the page this request draws next. */
export async function handDrawing(entry: Entry): Promise<void> {
  const { member, site, part, base, drawing } = entry;
  waiting.set(await headers(), { member, site, part, base, drawing });
}

/** Takes the drawing this request's action left, if it is the page's own. */
export async function takeDrawing(owner: Owner): Promise<Handed | undefined> {
  const request = await headers();
  const posted = request.get("content-type")?.startsWith("multipart/form-data");
  if (posted !== true) return undefined;
  const entry = waiting.get(request);
  waiting.delete(request);
  if (entry === undefined) return undefined;
  if (entry.member !== owner.member) return undefined;
  if (entry.site !== owner.site) return undefined;
  if (entry.part !== owner.part) return undefined;
  return { base: entry.base, drawing: entry.drawing };
}
