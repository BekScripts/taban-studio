/** What the builder decides about a site's address itself, without `URL`. */

/**
 * Whether a label of the address's host starts with `xn--`, in any case:
 * an international name written in punycode.
 *
 * `URL` can't be asked: which of these names it accepts changes between Node
 * versions. This reads the text as it was given, so on its own it misses a
 * name `URL` would rewrite into punycode (`https://bücher.example`), and it
 * also matches `/xn--` in a path. An address that equals its own origin is
 * neither.
 */
export function hasPunycodeLabel(address: string): boolean {
  return /(?:^|[/.])xn--/i.test(address);
}
