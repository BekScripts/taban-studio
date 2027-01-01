"""Finding the placeholders left in a site file, and hiding what their notes say."""

from dataclasses import dataclass
from typing import Final

from pydantic import BaseModel, JsonValue

from taban_domain.site_file.placeholders import Placeholder
from taban_domain.site_file.site import SiteFile


@dataclass(frozen=True)
class PlaceholderLocation:
    """A placeholder and where it sits in the site file.

    Attributes:
        path: The field's location: field names joined by dots, with list
            positions in brackets, counted from 0. For example
            `business.tagline`, `business.service_areas[1]` or
            `pages[0].sections[2].items[1].answer`.
        note: The placeholder's note on what is needed.
    """

    path: str
    note: str


def find_placeholders(site: SiteFile) -> list[PlaceholderLocation]:
    """List every placeholder in a site file, in file order.

    A site with any placeholder left must not be published.

    Args:
        site: A validated site file.

    Returns:
        Each placeholder with its location. Empty when every fact is filled in.
    """
    found: list[PlaceholderLocation] = []
    _walk(site, "", found)
    return found


def _walk(value: object, path: str, found: list[PlaceholderLocation]) -> None:
    if isinstance(value, Placeholder):
        found.append(PlaceholderLocation(path, value.note))
    elif isinstance(value, BaseModel):
        for name in type(value).model_fields:
            _walk(getattr(value, name), f"{path}.{name}" if path else name, found)
    elif isinstance(value, list):
        for index, item in enumerate(value):
            _walk(item, f"{path}[{index}]", found)


PREVIEW_LINK_NOTE: Final = "details to be confirmed"
"""What every placeholder says on a preview link, after the badge's "Needs:"."""


def hide_placeholder_notes(site: SiteFile) -> SiteFile:
    """Copy a site file with every placeholder's note replaced by `PREVIEW_LINK_NOTE`.

    A note is written for the team, in free text, and a preview link is opened
    by a client. The placeholders stay, so what is missing still shows as
    missing. Nothing else changes.

    Args:
        site: A validated site file.

    Returns:
        The copy. `site` is left as it is.
    """
    return SiteFile.model_validate(_hidden(site.model_dump(mode="json")))


def _hidden(value: JsonValue) -> JsonValue:
    if isinstance(value, dict):
        if value.get("placeholder") is True:
            return {"placeholder": True, "note": PREVIEW_LINK_NOTE}
        return {key: _hidden(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_hidden(item) for item in value]
    return value
