"""The base class every site file model inherits from."""

from pydantic import BaseModel, ConfigDict


class SiteModel(BaseModel):
    """A site file model. Unknown fields are rejected, never silently dropped."""

    model_config = ConfigDict(extra="forbid")
