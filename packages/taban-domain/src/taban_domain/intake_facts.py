"""Intake facts: the site file's facts, taken from an intake without AI.

Generation must never pass a fact through a model: a model can reword a phone
number or fill in hours nobody gave. `intake_facts` maps one intake to the
site file's `Business` and the services, following the table in the intake
reference ("For generation"):

- a known value is copied across unchanged;
- an unknown one, where the site file takes a `Fillable`, becomes a
  placeholder whose note says what to ask the client for;
- not applicable leaves the field out (`None`).

`presence.website`, `presence.other_links` and `notes` are material for
generation to read, never facts, so nothing here copies them. Neither is
`package`, which decides pages, not facts. `tagline` and `about` are always
placeholders: writing them is generation's job.

A business that only travels to its customers (`serves: on_site`) never
carries an address into the site file, even a known one: the intake keeps it
for the team, and the published site's source doesn't hold a sole trader's
home address.
"""

from dataclasses import dataclass
from typing import Final

from taban_domain.records.intake import (
    LABELS,
    Intake,
    IntakeBusiness,
    IntakeGap,
    IntakePresence,
    IntakeService,
    Known,
    KnownAddress,
    KnownBusinessKind,
    KnownBusinessName,
    KnownServes,
    KnownTitle,
    NotApplicable,
    Unknown,
    intake_gaps,
)
from taban_domain.site_file._base import SiteModel
from taban_domain.site_file._types import Heading, Price, ShortText
from taban_domain.site_file.business import (
    Business,
    BusinessKind,
    OpeningHours,
    PostalAddress,
    Serves,
    SocialLinks,
)
from taban_domain.site_file.placeholders import Fillable, Placeholder

REFUSED_WHEN_MISSING: Final = frozenset(
    {
        "business.name",
        "business.trade",
        "business.kind",
        "business.serves",
        "business.address",
        "business.service_areas",
    }
)
"""The `intake_gaps` fields the site file can't hold as a placeholder. Any of
them missing, and there is no site file to make."""

TAGLINE_NOTE: Final = "Generation writes this: one line under the name, from the intake."
ABOUT_NOTE: Final = "Generation writes this: a paragraph about the business, from the intake."


class ServiceFact(SiteModel):
    """One service, as facts for generation to place into sections.

    Attributes:
        name: The service's name, as the team entered it.
        description: What it covers, as the team entered it; `None` when the
            intake gives none.
        price: The price as the business writes it, or a placeholder when
            nobody has asked yet. `None` when the business doesn't publish a
            price, so the service belongs in no price list.
    """

    name: Heading
    description: ShortText | None = None
    price: Fillable[Price] | None = None


@dataclass(frozen=True)
class FactPlaceholder:
    """A fact the mapping left as a placeholder, and why.

    Attributes:
        path: Where it is, in `find_placeholders`' format: `business.phone`,
            `services[2].price`.
        field: The intake field it stands for, dotted as in `IntakeGap`:
            `contact.phone`, `services.2.price`. `None` for the tagline and
            the about text, which generation writes.
        note: The placeholder's note.
    """

    path: str
    field: str | None
    note: str


@dataclass(frozen=True)
class IntakeFacts:
    """The site file's facts, taken from one intake.

    Attributes:
        business: The site file's business, every fact either the intake's
            value or a placeholder.
        services: The services, in the order the team entered them.
        placeholders: Every placeholder in `business` and `services`, in that
            order.
        left_out: Unknown facts the site file can't hold as a placeholder
            (the social links), so they are left off the site.
    """

    business: Business
    services: list[ServiceFact]
    placeholders: list[FactPlaceholder]
    left_out: list[IntakeGap]


class MissingFactsError(ValueError):
    """The intake lacks a fact the site file can't leave as a placeholder.

    Attributes:
        missing: Every such gap, in `intake_gaps` order. Never empty.
    """

    def __init__(self, missing: list[IntakeGap]) -> None:
        self.missing = tuple(missing)
        lines = "\n".join(f"- {gap.field}: {gap.label}" for gap in self.missing)
        super().__init__(f"The intake can't make a site file yet:\n{lines}")


def intake_facts(intake: Intake) -> IntakeFacts:
    """Map one intake version to the site file's facts, without AI.

    A draft intake maps too: only the facts the site file can't leave as a
    placeholder are required. Those are the business's name, trade, kind and
    how it serves customers; an address when customers come to it; and at
    least one service area when it goes to them.

    Args:
        intake: The intake version to map. It is not changed.

    Returns:
        The business and services, with every placeholder listed.

    Raises:
        MissingFactsError: A required fact is unknown, or contradicts how the
            business serves its customers. Every such gap is listed.
    """
    missing = [gap for gap in intake_gaps(intake).missing if gap.field in REFUSED_WHEN_MISSING]
    if missing:
        raise MissingFactsError(missing)
    name, trade, kind, serves = _required(intake.business)
    found: list[FactPlaceholder] = []
    left_out: list[IntakeGap] = []
    contact = intake.contact
    business = Business(
        name=name,
        trade=trade,
        kind=kind,
        serves=serves,
        tagline=_placeholder(found, "business.tagline", None, TAGLINE_NOTE),
        about=_placeholder(found, "business.about", None, ABOUT_NOTE),
        phone=_fill(found, contact.phone, "business.phone", "contact.phone"),
        lead_email=_fill(found, contact.lead_email, "business.lead_email", "contact.lead_email"),
        address=_address(intake.business, serves),
        service_areas=list(intake.business.service_areas),
        hours=_hours(found, intake),
        booking_url=_optional(
            found, contact.booking_url, "business.booking_url", "contact.booking_url"
        ),
        order_url=_optional(found, contact.order_url, "business.order_url", "contact.order_url"),
        social=_social(left_out, intake.presence),
    )
    services = [_service(found, index, service) for index, service in enumerate(intake.services)]
    return IntakeFacts(business=business, services=services, placeholders=found, left_out=left_out)


def _required(business: IntakeBusiness) -> tuple[str, str, BusinessKind, Serves]:
    match business.name, business.trade, business.kind, business.serves:
        case (
            KnownBusinessName(value=name),
            KnownTitle(value=trade),
            KnownBusinessKind(value=kind),
            KnownServes(value=serves),
        ):
            return name, trade, kind, serves
    # intake_gaps reports each of these as missing, so the refusal comes first.
    raise AssertionError("unreachable: a required business fact is unknown")  # pragma: no cover


def _ask(label: str) -> str:
    return f"Ask the client for {label[0].lower()}{label[1:]}"


def _placeholder(
    found: list[FactPlaceholder], path: str, field: str | None, note: str
) -> Placeholder:
    found.append(FactPlaceholder(path, field, note))
    return Placeholder(placeholder=True, note=note)


def _fill(
    found: list[FactPlaceholder], fact: Known[str] | Unknown, path: str, field: str
) -> str | Placeholder:
    if isinstance(fact, Known):
        return fact.value
    return _placeholder(found, path, field, _ask(LABELS[field]))


def _optional(
    found: list[FactPlaceholder], fact: Known[str] | Unknown | NotApplicable, path: str, field: str
) -> str | Placeholder | None:
    if isinstance(fact, NotApplicable):
        return None
    return _fill(found, fact, path, field)


def _address(business: IntakeBusiness, serves: Serves) -> PostalAddress | None:
    # A business that only travels keeps its address in the intake, never in the site file.
    if serves == "on_site" or not isinstance(business.address, KnownAddress):
        return None
    return business.address.value.model_copy(deep=True)


def _hours(found: list[FactPlaceholder], intake: Intake) -> OpeningHours | Placeholder:
    hours = intake.hours
    if isinstance(hours, Unknown):
        return _placeholder(found, "business.hours", "hours", _ask(LABELS["hours"]))
    return OpeningHours(
        periods=[period.model_copy() for period in hours.value.periods],
        note=hours.value.note,
    )


def _social(left_out: list[IntakeGap], presence: IntakePresence) -> SocialLinks:
    links: dict[str, str | None] = {}
    for name in ("facebook", "instagram", "google_business_profile"):
        fact = getattr(presence, name)
        field = f"presence.{name}"
        if isinstance(fact, Unknown):
            left_out.append(IntakeGap(field, LABELS[field]))
        links[name] = fact.value if isinstance(fact, Known) else None
    return SocialLinks.model_validate(links)


def _service(found: list[FactPlaceholder], index: int, service: IntakeService) -> ServiceFact:
    price: str | Placeholder | None
    if isinstance(service.price, Unknown):
        note = _ask(f"The price of {service.name}")
        price = _placeholder(found, f"services[{index}].price", f"services.{index}.price", note)
    else:
        price = service.price.value if isinstance(service.price, Known) else None
    return ServiceFact(name=service.name, description=service.description, price=price)
