"""Placeholders: how a site file marks a fact nobody has supplied yet.

A missing fact becomes a placeholder, never a plausible guess. A field typed
`Fillable[T]` holds either a real `T` or a `Placeholder`, and a site with any
placeholder left in it must not be published.
"""

from typing import Annotated, Literal, TypeVar

from pydantic import Discriminator, Field, Tag

from solise_domain.site_file._base import SiteModel
from solise_domain.site_file._types import Note

T = TypeVar("T")

VALUE_TAG = "value"
PLACEHOLDER_TAG = "is_placeholder"
"""Union tags Pydantic puts in error locations. Neither may be a field name."""


class Placeholder(SiteModel):
    """A fact that still has to be supplied, with a note on what is needed."""

    placeholder: Literal[True] = Field(description="Always true: marks this value as missing.")
    note: Note = Field(
        description="What is needed and from whom, e.g. 'Owner to confirm years in business'."
    )


def _value_or_placeholder(value: object) -> str:
    """Pick the union branch by shape: an object with a `placeholder` key is one."""
    if isinstance(value, Placeholder) or (isinstance(value, dict) and "placeholder" in value):
        return PLACEHOLDER_TAG
    return VALUE_TAG


Fillable = Annotated[
    Annotated[T, Tag(VALUE_TAG)] | Annotated[Placeholder, Tag(PLACEHOLDER_TAG)],
    Discriminator(_value_or_placeholder),
]
"""A field that holds either a real value or a `Placeholder`.

The discriminator routes by input shape, so a validation error reports only
the branch that applies instead of a failure for each.
"""
