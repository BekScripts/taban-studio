/** The `xn--` rule itself: text in, answer out, with no `URL` involved. */
import { describe, expect, it } from "vitest";

import { hasPunycodeLabel } from "./address.ts";

describe("hasPunycodeLabel", () => {
  it.each([
    ["a valid name", "https://xn--bcher-kva.example"],
    ["a name that does not decode", "https://xn--a.example"],
    ["a name parsers disagree on", "https://xn--bmb03y.example"],
    ["capitals", "https://XN--BCHER-KVA.example"],
    ["mixed case", "https://Xn--bcher-kva.example"],
    ["a later label", "https://shop.xn--bcher-kva.example"],
    ["a later label in capitals", "https://shop.XN--BCHER-KVA.example"],
    ["the last label", "https://fictional-falls.xn--bcher-kva"],
    ["a closing slash", "https://xn--bcher-kva.example/"],
    ["a trailing dot", "https://xn--bcher-kva.example."],
    ["a port", "https://xn--bcher-kva.example:8443"],
    ["the prefix alone", "https://xn--"],
    ["no scheme", "xn--bcher-kva.example"],
  ])("finds %s: %s", (_, address) => {
    expect(hasPunycodeLabel(address)).toBe(true);
  });

  it.each([
    ["a plain name", "https://fictional-falls.example"],
    ["xn-- inside a label", "https://axn--b.example"],
    ["xn-- after a hyphen", "https://a-xn--b.example"],
    ["one hyphen", "https://xn-falls.example"],
    ["a label that is only xn", "https://xn.example"],
    ["an IPv6 address", "https://[2001:db8::1]"],
    ["no text", ""],
  ])("does not find %s: %s", (_, address) => {
    expect(hasPunycodeLabel(address)).toBe(false);
  });
});
