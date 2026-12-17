"""The business the site is for: facts rendered in the header, footer and sections."""

from typing import Literal

from pydantic import Field

from solise_domain.site_file._base import SiteModel
from solise_domain.site_file._types import (
    BusinessName,
    CountryCode,
    Email,
    Heading,
    HttpsUrl,
    LongText,
    Note,
    Phone,
    PlaceName,
    Time,
    Title,
)
from solise_domain.site_file.placeholders import Fillable

Weekday = Literal["mon", "tue", "wed", "thu", "fri", "sat", "sun"]

BusinessKind = Literal[
    "trade",
    "home_services",
    "beauty",
    "wellness",
    "food",
    "fitness",
    "health",
    "auto",
    "retail",
    "education",
    "pet_care",
    "other",
]
"""What kind of business it is, from a fixed list. It chooses things such as
the wording of the main button; `trade` holds the free-text description."""

Serves = Literal["at_location", "on_site", "both"]
"""Where the business meets its customers: at_location (customers come to
it), on_site (it goes to them) or both."""


class PostalAddress(SiteModel):
    """A street address the business is happy to publish."""

    street: PlaceName = Field(description="Street and number, e.g. '12 Example Lane'.")
    city: PlaceName = Field(description="Town or city.")
    region: PlaceName = Field(description="State, county or region.")
    postal_code: PlaceName = Field(description="ZIP or postal code.")
    country: CountryCode = Field(default="US", description="Two-letter country code, e.g. US.")


class OpeningPeriod(SiteModel):
    """One span of opening time on one weekday."""

    day: Weekday = Field(description="The weekday this period falls on.")
    opens: Time = Field(description="Opening time, 24-hour HH:MM.")
    closes: Time = Field(
        description="Closing time, 24-hour HH:MM. May be earlier than `opens` for overnight hours."
    )


class OpeningHours(SiteModel):
    """When the business is open. A weekday with no period is closed."""

    periods: list[OpeningPeriod] = Field(
        description="Opening periods. A day may have several, for split shifts."
    )
    note: Fillable[Note] | None = Field(
        default=None, description="A line shown with the hours, e.g. '24/7 emergency call-outs'."
    )


class SocialLinks(SiteModel):
    """The business's profiles elsewhere. Each is optional."""

    facebook: HttpsUrl | None = Field(default=None, description="Facebook page URL.")
    instagram: HttpsUrl | None = Field(default=None, description="Instagram profile URL.")
    google_business_profile: HttpsUrl | None = Field(
        default=None, description="Google Business Profile URL."
    )
    yelp: HttpsUrl | None = Field(default=None, description="Yelp listing URL.")


class Business(SiteModel):
    """The business the site is for."""

    name: BusinessName = Field(description="The trading name. Never a placeholder.")
    trade: Title = Field(description="A short label for what they do, e.g. 'plumber', 'salon'.")
    kind: BusinessKind = Field(
        description="What kind of business it is: trade, home_services, beauty, wellness, "
        "food, fitness, health, auto, retail, education, pet_care or other. Chosen by the "
        "team, never guessed."
    )
    serves: Serves = Field(
        description="Where the business meets its customers. at_location: customers come to "
        "it, so an address is required and its service areas are optional. on_site: it goes "
        "to them, so at least one service area is required and the address, if any, is never "
        "shown. both: an address and at least one service area are required."
    )
    tagline: Fillable[Heading] = Field(description="One line under the name.")
    about: Fillable[LongText] = Field(description="A paragraph about the business.")
    phone: Fillable[Phone] = Field(
        description="The public phone number, international format, e.g. +15555550123."
    )
    lead_email: Fillable[Email] = Field(
        description="Where quote and contact requests are sent. Shown on the site only if a "
        "section chooses to."
    )
    address: Fillable[PostalAddress] | None = Field(
        default=None,
        description="The street address. Required when the business serves at_location or "
        "both; kept but never shown when it serves on_site, since many tradespeople work from "
        "home.",
    )
    service_areas: list[Fillable[PlaceName]] = Field(
        default_factory=list,
        description="Places the business serves, by name. At least one when it serves on_site "
        "or both; optional, and not shown, when it serves at_location.",
    )
    hours: Fillable[OpeningHours] = Field(description="Opening hours.")
    booking_url: Fillable[HttpsUrl] | None = Field(
        default=None,
        description="An absolute https:// URL for online booking. Required when the primary "
        "action is booking or any page has a booking section.",
    )
    order_url: Fillable[HttpsUrl] | None = Field(
        default=None,
        description="An absolute https:// URL for the business's own online ordering page "
        "(an ordering or delivery provider). Never anything Solise Digitals hosts. Required "
        "when the primary action is order.",
    )
    maps_url: HttpsUrl | None = Field(
        default=None,
        description="A link to the business on a map, used for 'Get directions' instead of a "
        "maps search built from the address.",
    )
    social: SocialLinks = Field(
        default_factory=SocialLinks, description="Links to the business's other profiles."
    )
