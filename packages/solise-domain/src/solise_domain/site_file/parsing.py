"""Reading a site file: migrate, validate, and explain any failure plainly."""

import json
from collections.abc import Mapping, Sequence

from pydantic import ValidationError
from pydantic_core import ErrorDetails

from solise_domain.site_file._types import PATTERN_HINTS
from solise_domain.site_file.errors import SiteFileError, SiteFileIssue
from solise_domain.site_file.migrations import migrate
from solise_domain.site_file.placeholders import PLACEHOLDER_TAG, VALUE_TAG
from solise_domain.site_file.sections import SECTION_LAYOUTS
from solise_domain.site_file.site import SITE_RULES_ERROR, SiteFile

_FILLABLE_TAGS = frozenset({VALUE_TAG, PLACEHOLDER_TAG})
# Discriminated-union tags appear in an error location straight after a list
# index (sections[2].hero.layout). Some are also field names (business.about),
# so they are dropped only in that position.
_INDEXED_UNION_TAGS = frozenset({*SECTION_LAYOUTS, "image", "video"})
# A video section's `source` is a union told apart by `kind`: its tag follows
# the field name (sections[2].source.link.url).
_FIELD_UNION_TAGS: dict[str, frozenset[str]] = {"source": frozenset({"file", "link"})}


def parse_site_file(data: Mapping[str, object]) -> SiteFile:
    """Read a site file from already-parsed JSON.

    Runs any migrations needed to reach the current schema version, then
    validates the whole file.

    Args:
        data: The JSON object for one site file, e.g. from `json.loads`.

    Returns:
        The validated site file.

    Raises:
        SiteFileError: If the data is not a JSON object, has a missing or
            unknown `schema_version`, or breaks any rule. `issues` lists every
            problem found, each with its location.
    """
    if not isinstance(data, Mapping):
        raise SiteFileError(
            [SiteFileIssue("", f"A site file must be a JSON object, not {type(data).__name__}.")]
        )
    current = migrate(data)
    try:
        return SiteFile.model_validate(current)
    except ValidationError as exc:
        raise SiteFileError(_issues(exc.errors())) from None


def format_location(loc: Sequence[int | str]) -> str:
    """Render a Pydantic error location as a site file path.

    Union tags Pydantic inserts are dropped, so the result names only real
    fields and list positions, e.g. `pages[0].sections[2].heading`.

    Args:
        loc: The `loc` of a Pydantic error.

    Returns:
        The path, or an empty string for the file as a whole.
    """
    path = ""
    previous: int | str | None = None
    for segment in loc:
        is_tag = (
            segment in _FILLABLE_TAGS
            or (isinstance(previous, int) and segment in _INDEXED_UNION_TAGS)
            or (isinstance(previous, str) and segment in _FIELD_UNION_TAGS.get(previous, ()))
        )
        previous = segment
        if is_tag:
            continue
        if isinstance(segment, int):
            path += f"[{segment}]"
        else:
            path += f".{segment}" if path else segment
    return path


def _issues(errors: list[ErrorDetails]) -> list[SiteFileIssue]:
    issues: list[SiteFileIssue] = []
    for error in errors:
        location = format_location(error["loc"])
        if error["type"] == SITE_RULES_ERROR:
            raw = error.get("ctx", {}).get("issues", [])
            issues.extend(SiteFileIssue(str(loc), str(msg)) for loc, msg in raw)
        else:
            issues.append(SiteFileIssue(location, _message(error)))
    return issues


def _message(error: ErrorDetails) -> str:
    """Turn one Pydantic error into a sentence a person can act on."""
    kind = error["type"]
    value = error.get("input")
    ctx = error.get("ctx", {})
    if kind == "extra_forbidden":
        name = error["loc"][-1] if error["loc"] else "?"
        return f"Unknown field {name!r}. Remove it or check the spelling."
    if kind == "missing":
        return "This field is required."
    if kind == "string_pattern_mismatch":
        hint = PATTERN_HINTS.get(str(ctx.get("pattern")), f"the pattern {ctx.get('pattern')}")
        return f"{value!r} is not valid here: expected {hint}."
    if kind == "int_type":
        return f"{_as_json(value)} is not a whole number. Write it as a plain number, like 4."
    if kind == "literal_error":
        return f"{value!r} is not allowed here. {error['msg']}."
    return f"{error['msg']}."


def _as_json(value: object) -> str:
    """Show a value the way it was written in the JSON file."""
    try:
        return json.dumps(value)
    except TypeError:
        return repr(value)
