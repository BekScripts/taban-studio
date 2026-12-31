/**
 * For tests only: a page's addresses and ids as a full HTML parser (jsdom's
 * `DOMParser`) reads them, to compare with the link check's own tokenizer.
 * Needs a test file running in the jsdom environment.
 */
import { cssAddresses, META_ADDRESSES, srcsetAddresses } from "./links.ts";
import type { Address, PageScan } from "./links.ts";

/** The addresses and ids `scanPage` should find, read by `DOMParser`. */
export function domScan(html: string): PageScan {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const addresses: Address[] = [];
  for (const element of doc.querySelectorAll("*")) {
    for (const { name, value } of element.attributes) {
      if (["href", "src", "poster"].includes(name)) {
        addresses.push({ attribute: name, value });
      } else if (name === "srcset" || name === "imagesrcset") {
        for (const address of srcsetAddresses(value)) {
          addresses.push({ attribute: name, value: address });
        }
      } else if (name === "style") {
        addresses.push(...cssAddresses(value));
      } else if (name === "srcdoc") {
        addresses.push(...domScan(value).addresses);
      }
    }
    const property =
      element.getAttribute("property") ?? element.getAttribute("name");
    if (
      element.localName === "meta" &&
      property !== null &&
      META_ADDRESSES.has(property.toLowerCase())
    ) {
      addresses.push({
        attribute: "content",
        value: element.getAttribute("content") ?? "",
      });
    }
    if (element.localName === "style") {
      addresses.push(...cssAddresses(element.textContent));
    }
  }
  const ids = new Set(
    [...doc.querySelectorAll("[id]")].map((element) => element.id),
  );
  return { addresses, ids };
}
