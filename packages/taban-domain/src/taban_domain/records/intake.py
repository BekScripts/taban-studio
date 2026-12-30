"""Intakes: what the team writes down about a client's business.

The intake is generation's only source of facts. Each fact records which of
three states it is in, because "nobody has asked yet" is not the same as "the
business has none":

- `known`: the team has the value. `{"state": "known", "value": ...}`
- `unknown`: not asked yet, or the client doesn't know. `{"state": "unknown"}`
- `not_applicable`: the business has none, such as no website.
  `{"state": "not_applicable"}`. Only facts a business can lack allow it.

A fact left out of the input is `unknown`, so a draft can be sparse. Lists
(services, service areas, other links) are plain lists: an empty one means
nothing has been recorded, never "none".

Wherever a fact means what a site file field means, it has the site file's
type, so generation copies a known value across unchanged. An intake is never
refused for being incomplete: `intake_gaps` says what is missing.

Every save is a new, immutable version, numbered 1, 2, 3… within its client,
and the client points at its current one.
"""

from collections.abc import Iterator
from dataclasses import dataclass
from datetime import datetime
from typing import Annotated, Final, Literal
from uuid import UUID

from pydantic import Field, JsonValue, PositiveInt, StringConstraints

from taban_domain.records._base import RecordModel
from taban_domain.records.clients import Notes
from taban_domain.site_file._types import (
    BusinessName,
    Email,
    Heading,
    HttpsUrl,
    Label,
    Note,
    Phone,
    PlaceName,
    Price,
    ShortText,
    Title,
)
from taban_domain.site_file.business import BusinessKind, OpeningPeriod, PostalAddress, Serves

INTAKE_FORMAT_VERSION: Final = 1
"""The intake format this code writes. A change to a field's meaning raises it."""

Package = Literal["launch_page", "business_site", "site_booking"]
"""The package sold, as on the public site: Launch Page, Business Site, or Site + Booking."""

WEB_LINK_PATTERN = r"^https?://\S+$"
WebLink = Annotated[str, StringConstraints(pattern=WEB_LINK_PATTERN, max_length=2048)]
"""A link the team reads but the site never publishes, so `http://` is allowed:
many local businesses' old sites still use it."""

MAX_SERVICES: Final = 40
MAX_SERVICE_AREAS: Final = 30
MAX_OTHER_LINKS: Final = 10
MAX_PERIODS: Final = 14


class Known[T](RecordModel):
    """A fact the team has.

    Attributes:
        state: Always `known`.
        value: The fact.
    """

    state: Literal["known"] = "known"
    value: T


class Unknown(RecordModel):
    """A fact nobody has supplied yet: not asked, or the client doesn't know."""

    state: Literal["unknown"] = "unknown"


class NotApplicable(RecordModel):
    """A fact the business has none of, such as no website or no booking link."""

    state: Literal["not_applicable"] = "not_applicable"


class IntakeHours(RecordModel):
    """When the business is open, in the site file's model.

    Attributes:
        periods: Opening periods; a weekday with none is closed.
        note: A line about the hours, such as '24/7 emergency call-outs'.
    """

    periods: list[OpeningPeriod] = Field(min_length=1, max_length=MAX_PERIODS)
    note: Note | None = None


# Each kind of known value is a named model, so the API's schema names it
# plainly rather than after its type parameters.


class KnownBusinessName(Known[BusinessName]):
    """A known business name."""


class KnownTitle(Known[Title]):
    """A known short label, such as the trade."""


class KnownBusinessKind(Known[BusinessKind]):
    """A known kind of business."""


class KnownServes(Known[Serves]):
    """Known: where the business meets its customers."""


class KnownAddress(Known[PostalAddress]):
    """A known street address."""


class KnownPhone(Known[Phone]):
    """A known phone number."""


class KnownEmail(Known[Email]):
    """A known email address."""


class KnownHttpsUrl(Known[HttpsUrl]):
    """A known https:// link, one the site may publish."""


class KnownWebLink(Known[WebLink]):
    """A known http:// or https:// link, one the site never publishes."""


class KnownPrice(Known[Price]):
    """A known price, as the business writes it."""


class KnownHours(Known[IntakeHours]):
    """Known opening hours."""


class KnownPackage(Known[Package]):
    """The package sold."""


BusinessNameFact = Annotated[KnownBusinessName | Unknown, Field(discriminator="state")]
TitleFact = Annotated[KnownTitle | Unknown, Field(discriminator="state")]
BusinessKindFact = Annotated[KnownBusinessKind | Unknown, Field(discriminator="state")]
ServesFact = Annotated[KnownServes | Unknown, Field(discriminator="state")]
AddressFact = Annotated[KnownAddress | Unknown | NotApplicable, Field(discriminator="state")]
PhoneFact = Annotated[KnownPhone | Unknown, Field(discriminator="state")]
EmailFact = Annotated[KnownEmail | Unknown, Field(discriminator="state")]
HttpsUrlFact = Annotated[KnownHttpsUrl | Unknown | NotApplicable, Field(discriminator="state")]
WebLinkFact = Annotated[KnownWebLink | Unknown | NotApplicable, Field(discriminator="state")]
PriceFact = Annotated[KnownPrice | Unknown | NotApplicable, Field(discriminator="state")]
HoursFact = Annotated[KnownHours | Unknown, Field(discriminator="state")]
PackageFact = Annotated[KnownPackage | Unknown, Field(discriminator="state")]


class IntakeBusiness(RecordModel):
    """The business: who it is and where it meets its customers.

    Attributes:
        name: The trading name.
        trade: A short label for what they do, such as 'plumber' or 'nail salon'.
        kind: What kind of business it is, from the site file's list.
        serves: Whether customers come to it, it goes to them, or both.
        address: Its street address; not applicable when it has no public one.
        service_areas: The places it travels to, by name.
    """

    name: BusinessNameFact = Field(default_factory=Unknown)
    trade: TitleFact = Field(default_factory=Unknown)
    kind: BusinessKindFact = Field(default_factory=Unknown)
    serves: ServesFact = Field(default_factory=Unknown)
    address: AddressFact = Field(default_factory=Unknown)
    service_areas: list[PlaceName] = Field(default_factory=list, max_length=MAX_SERVICE_AREAS)


class IntakeContact(RecordModel):
    """How customers reach the business.

    Attributes:
        phone: The public phone number, in international format.
        lead_email: The client's own address, where leads are sent.
        booking_url: The online booking page, if any.
        order_url: The online ordering page, if any.
    """

    phone: PhoneFact = Field(default_factory=Unknown)
    lead_email: EmailFact = Field(default_factory=Unknown)
    booking_url: HttpsUrlFact = Field(default_factory=Unknown)
    order_url: HttpsUrlFact = Field(default_factory=Unknown)


class IntakeService(RecordModel):
    """One service the business offers.

    Attributes:
        name: The service's name.
        description: A sentence or two on what it covers.
        price: Its price as the business writes it; not applicable when the
            business doesn't publish one.
    """

    name: Heading
    description: ShortText | None = None
    price: PriceFact = Field(default_factory=Unknown)


class OtherLink(RecordModel):
    """A link to the business somewhere else.

    Attributes:
        label: What it is, such as 'Yelp'.
        url: The link.
    """

    label: Label
    url: WebLink


class IntakePresence(RecordModel):
    """The business's existing presence online.

    Attributes:
        website: Its existing website.
        facebook: Its Facebook page.
        google_business_profile: Its Google Business Profile.
        instagram: Its Instagram profile.
        other_links: Anything else, such as a Yelp listing.
    """

    website: WebLinkFact = Field(default_factory=Unknown)
    facebook: HttpsUrlFact = Field(default_factory=Unknown)
    google_business_profile: HttpsUrlFact = Field(default_factory=Unknown)
    instagram: HttpsUrlFact = Field(default_factory=Unknown)
    other_links: list[OtherLink] = Field(default_factory=list, max_length=MAX_OTHER_LINKS)


class Intake(RecordModel):
    """Everything the team has written down about a client's business.

    Attributes:
        format_version: The intake format version.
        business: Who the business is and where it meets its customers.
        contact: How customers reach it.
        services: What it offers, in the order the team entered them.
        hours: When it is open.
        presence: Where it already is online.
        package: The package sold.
        notes: Anything else the team wants generation to know.
    """

    format_version: Literal[1] = INTAKE_FORMAT_VERSION
    business: IntakeBusiness = Field(default_factory=IntakeBusiness)
    contact: IntakeContact = Field(default_factory=IntakeContact)
    services: list[IntakeService] = Field(default_factory=list, max_length=MAX_SERVICES)
    hours: HoursFact = Field(default_factory=Unknown)
    presence: IntakePresence = Field(default_factory=IntakePresence)
    package: PackageFact = Field(default_factory=Unknown)
    notes: Notes | None = None


@dataclass(frozen=True)
class IntakeGap:
    """A fact still to fill in.

    Attributes:
        field: Where it is, dotted: `contact.phone`, `services.2.price`.
        label: What it is, in words for the team.
    """

    field: str
    label: str


@dataclass(frozen=True)
class IntakeGaps:
    """What an intake still lacks.

    Attributes:
        missing: Facts it needs before it counts as complete.
        still_to_ask: Other facts nobody has supplied yet. They don't stop
            it being complete.
    """

    missing: list[IntakeGap]
    still_to_ask: list[IntakeGap]

    @property
    def complete(self) -> bool:
        """Whether the intake has every fact it needs."""
        return not self.missing


def intake_gaps(intake: Intake) -> IntakeGaps:
    """Work out what an intake still lacks.

    Complete means: the business's name, trade, kind and how it serves
    customers are known; an address is known when customers come to it, and
    at least one service area is given when it goes to them; the phone, the
    lead email, at least one service, the hours and the package are known; and
    a booking link is known when the package is Site + Booking.

    Args:
        intake: The intake.

    Returns:
        The missing facts, and the unknown ones that don't count against it.
    """
    missing = list(_missing(intake))
    blocking = {gap.field for gap in missing}
    still_to_ask = [gap for gap in _unknown(intake) if gap.field not in blocking]
    return IntakeGaps(missing=missing, still_to_ask=still_to_ask)


def _missing(intake: Intake) -> Iterator[IntakeGap]:
    business, contact = intake.business, intake.contact
    required: list[tuple[str, RecordModel]] = [
        ("business.name", business.name),
        ("business.trade", business.trade),
        ("business.kind", business.kind),
        ("business.serves", business.serves),
    ]
    for field, fact in required:
        if not isinstance(fact, Known):
            yield _gap(field)
    serves = business.serves.value if isinstance(business.serves, KnownServes) else None
    if serves in ("at_location", "both") and not isinstance(business.address, KnownAddress):
        yield _gap("business.address")
    if serves in ("on_site", "both") and not business.service_areas:
        yield _gap("business.service_areas")
    if not isinstance(contact.phone, KnownPhone):
        yield _gap("contact.phone")
    if not isinstance(contact.lead_email, KnownEmail):
        yield _gap("contact.lead_email")
    if not intake.services:
        yield _gap("services")
    if not isinstance(intake.hours, KnownHours):
        yield _gap("hours")
    if not isinstance(intake.package, KnownPackage):
        yield _gap("package")
    elif intake.package.value == "site_booking" and not isinstance(
        contact.booking_url, KnownHttpsUrl
    ):
        yield _gap("contact.booking_url")


def _unknown(intake: Intake) -> Iterator[IntakeGap]:
    business, contact, presence = intake.business, intake.contact, intake.presence
    facts: list[tuple[str, RecordModel]] = [
        ("business.name", business.name),
        ("business.trade", business.trade),
        ("business.kind", business.kind),
        ("business.serves", business.serves),
        ("business.address", business.address),
        ("contact.phone", contact.phone),
        ("contact.lead_email", contact.lead_email),
        ("contact.booking_url", contact.booking_url),
        ("contact.order_url", contact.order_url),
        ("hours", intake.hours),
        ("presence.website", presence.website),
        ("presence.facebook", presence.facebook),
        ("presence.google_business_profile", presence.google_business_profile),
        ("presence.instagram", presence.instagram),
        ("package", intake.package),
    ]
    for field, fact in facts:
        if isinstance(fact, Unknown):
            yield _gap(field)
    for index, service in enumerate(intake.services):
        if isinstance(service.price, Unknown):
            yield IntakeGap(f"services.{index}.price", f"The price of {service.name}")


LABELS: Final[dict[str, str]] = {
    "business.name": "The business's name",
    "business.trade": "What they do, in a word or two",
    "business.kind": "What kind of business it is",
    "business.serves": "Whether customers come to them, they go to customers, or both",
    "business.address": "The street address customers visit",
    "business.service_areas": "The places they travel to",
    "contact.phone": "The public phone number",
    "contact.lead_email": "The email address where leads go",
    "contact.booking_url": "The online booking link",
    "contact.order_url": "The online ordering link",
    "services": "At least one service",
    "hours": "The opening hours",
    "presence.website": "Their existing website",
    "presence.facebook": "Their Facebook page",
    "presence.google_business_profile": "Their Google Business Profile",
    "presence.instagram": "Their Instagram profile",
    "package": "The package sold",
}
"""What each fact is, in words for the team."""


def _gap(field: str) -> IntakeGap:
    return IntakeGap(field, LABELS[field])


class IntakeVersionSummary(RecordModel):
    """One saved version of a client's intake, without the intake.

    Attributes:
        id: The version's id.
        client_id: The client it belongs to.
        number: 1, 2, 3… within its client, in the order they were saved.
        format_version: The intake's `format_version` as stored.
        saved_by: The team member who saved it.
        saved_at: When it was saved.
    """

    id: UUID
    client_id: UUID
    number: PositiveInt
    format_version: PositiveInt
    saved_by: UUID
    saved_at: datetime


class StoredIntakeVersion(IntakeVersionSummary):
    """A saved version with its intake exactly as stored, not yet read.

    Attributes:
        intake: The stored JSON.
    """

    intake: dict[str, JsonValue]


class IntakeVersion(IntakeVersionSummary):
    """A saved version with its intake read.

    Attributes:
        intake: The intake.
    """

    intake: Intake
