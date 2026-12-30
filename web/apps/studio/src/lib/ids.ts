/** Ids from URLs: checked before they go anywhere. */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Whether a value from a URL is an id the API could have issued. */
export function isUuid(value: string): boolean {
  return UUID.test(value);
}
