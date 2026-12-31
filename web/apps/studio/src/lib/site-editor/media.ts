/**
 * The photos and videos a media field can choose from.
 *
 * This is the picker's whole contract with the media themselves. Today it
 * lists what the site file already holds, by kind and alt text. Task #34
 * adds a thumbnail address to each and an upload, without changing a form.
 */
import { isRecord, own } from "./draft.ts";
import type { Json, JsonObject } from "./schema.ts";

/** A photo or video a media field can name. */
export interface MediaOption {
  readonly id: string;
  readonly kind: "image" | "video";
  /** Its alt text; a video may have none. */
  readonly alt: string | undefined;
}

/** The site's photos and videos, in the order the site file lists them. */
export function mediaOptions(site: JsonObject): MediaOption[] {
  const media = own<Json>(site, "media");
  if (!Array.isArray(media)) return [];
  return (media as readonly Json[]).flatMap((entry): MediaOption[] => {
    if (!isRecord(entry)) return [];
    const id = own<Json>(entry, "id");
    const kind = own<Json>(entry, "kind");
    const alt = own<Json>(entry, "alt");
    if (typeof id !== "string" || (kind !== "image" && kind !== "video"))
      return [];
    return [{ id, kind, alt: typeof alt === "string" ? alt : undefined }];
  });
}

/** How an option reads in a list: "Photo: A copper van outside a workshop". */
export function mediaLabel(option: MediaOption): string {
  return `${option.kind === "video" ? "Video" : "Photo"}: ${option.alt ?? option.id}`;
}
