"""Reviews: real or absent.

There is deliberately no way to mark a review as a sample or a placeholder. A
review the business has not really received does not go in a site file.
"""

from typing import Literal

from pydantic import Field, StrictInt

from solise_domain.site_file._base import SiteModel
from solise_domain.site_file._types import BusinessName, HttpsUrl, LongText

ReviewSource = Literal["google", "yelp", "facebook", "angi", "client_provided"]


class Review(SiteModel):
    """A review the business really received, as it was published."""

    reviewer_name: BusinessName = Field(description="The reviewer's name as published.")
    text: LongText = Field(description="The review text, unedited.")
    rating: StrictInt | None = Field(
        default=None, ge=1, le=5, description="Star rating, a whole number from 1 to 5."
    )
    source: ReviewSource = Field(description="Where the review was published.")
    source_url: HttpsUrl | None = Field(default=None, description="A link to the original review.")
