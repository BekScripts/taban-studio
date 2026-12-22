"""The base class for stored records and their inputs."""

from typing import Annotated

from pydantic import BaseModel, ConfigDict, StringConstraints


class RecordModel(BaseModel):
    """A record or an input to one: immutable, and unknown fields are refused."""

    model_config = ConfigDict(frozen=True, extra="forbid")


Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
"""A name a person types: trimmed, 1 to 200 characters."""
