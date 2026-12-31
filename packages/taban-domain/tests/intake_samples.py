"""Fictional intakes for the taban-domain tests, the same every run.

`random_intake` makes an intake with each fact in a random state, from a
seeded `random.Random`. The property tests of `intake_facts` and of
`site_outline` both run it over `SEEDS`, so a change here changes what both
cover: keep each seed's intake the same.
"""

import random
from typing import get_args

from taban_domain import BusinessKind, Intake, Serves


def known(value: object) -> dict[str, object]:
    return {"state": "known", "value": value}


NA: dict[str, object] = {"state": "not_applicable"}
UNKNOWN: dict[str, object] = {"state": "unknown"}


SEEDS = range(500)
MARKER = "MATERIAL-NEVER-COPIED"
"""Put in every piece of material, so a copy of any of it is easy to find."""

KINDS: list[BusinessKind] = list(get_args(BusinessKind))
SERVES: list[Serves] = list(get_args(Serves))
NAMES = ["Fictional Falls Plumbing Co.", "Café Ñandú", "TBD", "Q", "N" * 100, "Ann's & Co"]
TRADES = ["plumber", "nail salon", "lawn care", "x", "T" * 60, "taquería"]
PLACES = ["Springfield", "Chatham", "Lower Sorrel Bank", "Ñandú Flats", "P" * 80, "Q"]
SERVICE_NAMES = ["Gutter cleaning", "Gutter cleaning", "Haircut", "S" * 120, "Ice cream"]
PRICES = ["$14", "from $45", "Market price", "9" * 24, "0"]
DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
TIMES = ["00:00", "07:30", "12:00", "17:45", "22:00", "23:59"]


def state(rng: random.Random, value: object, *, na: bool = False) -> dict[str, object]:
    roll = rng.random()
    if roll < 0.5:
        return known(value)
    if na and roll < 0.75:
        return NA
    return UNKNOWN


def random_intake(rng: random.Random, *, mappable: bool) -> Intake:
    """An intake with each fact in a random state. `mappable` keeps the refused facts given."""
    serves = rng.choice(SERVES)
    address = {
        "street": rng.choice(PLACES),
        "city": rng.choice(PLACES),
        "region": "Example State",
        "postal_code": rng.choice(["00000", "62701-1234"]),
        "country": rng.choice(["US", "CA"]),
    }
    areas = rng.choices(PLACES, k=rng.choice([0, 0, 1, 3, 30]))
    if mappable and serves != "on_site":
        address_fact = known(address)
    else:
        address_fact = state(rng, address, na=True)
    if mappable and serves != "at_location" and not areas:
        areas = [rng.choice(PLACES)]
    required = {
        "name": known(rng.choice(NAMES)),
        "trade": known(rng.choice(TRADES)),
        "kind": known(rng.choice(KINDS)),
        "serves": known(serves),
    }
    if not mappable:
        required = {key: fact if rng.random() < 0.8 else UNKNOWN for key, fact in required.items()}
    periods = [
        {"day": rng.choice(DAYS), "opens": rng.choice(TIMES), "closes": rng.choice(TIMES)}
        for _ in range(rng.randint(1, 14))
    ]
    hours: dict[str, object] = {"periods": periods}
    if rng.random() < 0.5:
        hours["note"] = rng.choice(["Call first.", "N" * 200, "24/7 call-outs"])
    services = []
    for _ in range(rng.choice([0, 1, 2, 5, 40])):
        service = {
            "name": rng.choice(SERVICE_NAMES),
            "price": state(rng, rng.choice(PRICES), na=True),
        }
        if rng.random() < 0.5:
            service["description"] = rng.choice(["Done by hand.", "D" * 300])
        services.append(service)
    return Intake.model_validate(
        {
            "business": {**required, "address": address_fact, "service_areas": areas},
            "contact": {
                "phone": state(rng, f"+1555555{rng.randint(1000, 9999)}"),
                "lead_email": state(rng, f"leads{rng.randint(1, 99)}@example.com"),
                "booking_url": state(rng, "https://booking.example/b", na=True),
                "order_url": state(rng, "https://order.example/o", na=True),
            },
            "services": services,
            "hours": state(rng, hours),
            "presence": {
                "website": state(
                    rng, f"{rng.choice(['http', 'https'])}://{MARKER}.example", na=True
                ),
                "facebook": state(rng, "https://social.example/f", na=True),
                "google_business_profile": state(rng, "https://maps.example/g", na=True),
                "instagram": state(rng, "https://social.example/i", na=True),
                "other_links": [
                    {"label": "Yelp", "url": f"https://yelp.example/{MARKER}/{index}"}
                    for index in range(rng.choice([0, 1, 10]))
                ],
            },
            "package": state(rng, rng.choice(["launch_page", "business_site", "site_booking"])),
            "notes": rng.choice([None, f"{MARKER}: the owner prefers texts."]),
        }
    )


def seeded(seed: int) -> random.Random:
    return random.Random(seed)  # noqa: S311  # reproducible test data, not a secret


def mappable_intake(seed: int) -> Intake:
    return random_intake(seeded(seed), mappable=True)
