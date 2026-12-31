"""Claims: the usual wording of each kind is found, and ordinary copy is left alone.

The refused and allowed lines are written by hand, so a pattern that is
removed or widened shows. `data/claims/held_out.json` is different: it was
written and committed before the patterns ran, by someone who hadn't seen
them, and no pattern has been changed to suit it. It says how much the guard
misses, so never tune a pattern to one of its lines.
"""

import json
import re
from pathlib import Path
from typing import get_args

import pytest

from taban_domain import CLAIM_PATTERNS, ClaimKind, ClaimPattern, claim_kinds

pytestmark = pytest.mark.unit

REFUSED: dict[ClaimKind, list[str]] = {
    "review": [
        "Read our reviews",
        "A great review every time",
        "Client testimonials",
        "FIVE-STAR service",
        "*five* *star*",
        "5\u2011star plumbing",
        "\uff15 star repairs",
        "4.5 stars & up, e.g. drains",
        "\u2605\u2605\u2605\u2605\u2605 plumbing",
        "\u2b50\u2b50\u2b50\u2b50\u2b50 plumbing",
        "Rated 4.9/5 by locals",
        "4.8 out of 5",
        "10/10 for tidiness",
        "Top-rated in Riverside",
        "Rated excellent on Google",
        "Rated 4.9 by the town",
        "A 4.9 Google rating",
        "4.9 overall rating",
        "Our Google rating says it all",
        "See what our customers say",
        "Our customers rate us excellent",
        "Hear from people we have helped",
        "Ask our customers",
        "Ask anyone in Riverside about us",
        "Known by word of mouth",
        "Don't just take our word for it",
        "Our regulars keep coming back",
        "The care that keeps people coming back",
        "Trusted by local families",
        "Loved by locals",
        "Recommended by your neighbours",
        "Highly recommended in Riverside",
        "We are highly recommended",
        "Join our happy customers",
        '"They fixed it the same day"',
        "\u201cThey fixed it the same day\u201d",
        "\u00abThey fixed it the same day\u00bb",
        "'They fixed it the same day'",
        "\u2018They didn\u2019t leave a mess behind\u2019",
        "Lovely tidy work \u2014 Jane D.",
    ],
    "statistic": [
        "98% of customers return",
        "98\uff05 on time",
        "98 per cent come back",
        "Fifty percent faster",
        "500+ jobs done",
        "\uff15\uff10\uff10\uff0b jobs done",
        "Over 1,200 homes cleaned",
        "More than 2k clients",
        "Hundreds of local customers",
        "Thousands of happy lawns",
        "Five hundred boilers repaired",
        "Over 40 families helped",
        "Nearly a thousand projects",
        "300 meals served",
        "Two thousand haircuts and counting",
        "Helping 40 families a month",
        "Serving 40 families locally",
        "Ninety kitchens fitted",
        "Nine out of ten come back",
        "9 in 10 call us again",
        "1 in 3 homes on this street use us",
        "Half of our work comes from old clients",
        "A team of 12",
        "Two vans, two plumbers",
        "Ten vans on the road",
        "Six trained stylists",
    ],
    "years": [
        "Over 20 years of experience",
        "20+ yrs in Riverside",
        "\uff12\uff10 years mending taps",
        "Twenty-five years in the trade",
        "Fifteen years on the tools",
        "Fifteen years' experience",
        "Local for 30 years",
        "20+ years",
        "Two decades of careful plumbing",
        "Half a century of plumbing",
        "Fixing taps for a decade",
        "Decades of experience",
        "Serving Riverside for years",
        "Baking in Riverside through the decades",
        "Generations of bakers",
        "A lifetime in plumbing",
        "We've been around a long time",
        "Since 2009",
        "Since\n2009",
        "Est. 1998",
        "EST 1998",
        "Established in 1998",
        "Trading since 1995",
        "Family-run since 1987",
        "In the same family since 1962",
        "We opened our doors in 2004",
        "Founded by two brothers",
        "A long-established salon",
        "How long have you been in business?",
        "Still in the trade",
        "A third-generation plumber",
        "In our 20th year",
        "Our tenth anniversary",
    ],
    "licence": [
        "Licensed plumbers",
        "Licenced plumbers",
        "Lice\u0301nsed plumbers",
        "**Licensed** plumbers",
        "LICENSED AND INSURED",
        "Not just licensed, but tidy",
        "Are you licensed?",
        "A licensed electrician",
        "State licence held",
        "Our plumbing license",
        "Lic. #123456",
        "Certified technicians",
        "City-certified electricians",
        "\ufb01tted by accredited hands",
        "Our team holds every state certification",
        "Every fitter holds a trade certificate",
        "Manufacturer-approved fitters",
        "Vet-approved grooming",
        "Approved installer",
        "Insurance-backed work",
        "City approved",
        "Fully qualified team",
        "Our qualifications",
        "Factory-trained fitters",
        "Trained to the highest standards",
        "Gas registered",
        "We are registered",
        "Registered with the city",
        "A registered nurse",
        "Our plumbers are registered",
        "Members of the plumbing guild",
        "Gas Safe plumbers",
        "Background-checked staff",
        "DBS checked",
        "Every cleaner is vetted",
        "Fully insured",
        "Fully\u00a0insured",
        "_Insured_ and tidy",
        "Are you insured?",
        "Public liability insurance",
        "Full insurance cover",
        "Liability cover",
        "We carry insurance",
        "Fully covered by insurance",
        "Our insurance covers the work",
        "Bonded and insured",
        "Licensed and bonded",
        "We are bonded",
        "Veteran-owned",
        "Woman-owned and local",
        "A minority-owned business",
    ],
    "award": [
        "Award-winning cuts",
        "AWARD\u2013WINNING cuts",
        "Multi-award-winning salon",
        "Prize-winning pies",
        "Our accolades",
        "Voted best salon",
        "Winner, best pie",
        "Winners of the pie contest",
        "Regional finalists",
        "Nominated twice",
        "Salon of the year",
        "As seen on television",
        "The #1 plumber",
        "\u21161 in Riverside",
        "Number one in Riverside",
        "Riverside\u2019s No. 1",
        "Best in Riverside",
        "BEST IN RIVERSIDE",
        "The friendliest salon in Riverside",
        "The finest cuts in town",
        "The best plumbers around",
        "The best haircuts around",
        "Simply the best",
        "Riverside's best cuts",
        "Riverside's top barbers",
        "The town's favourite cafe",
        "The best plumber",
        "The top salon",
        "The favourite salon of every street",
        "Recognised as the best",
        "The top choice for lawn care",
        "A leading local firm",
        "Industry-leading care",
        "Most trusted locally",
        "The most trusted name in lawn care",
        "Second to none",
        "Unbeatable prices",
        "Nobody does it better",
        "Ranked first in Riverside",
        "Recognised by the industry",
    ],
    "guarantee": [
        "Satisfaction guaranteed",
        "Guarant\u00e9ed work",
        "A GUARANTEE on every job",
        "We can't guarantee a time",
        "12-month warranty",
        "Work under warranty",
        "Warranty repairs",
        "Or your money back",
        "Or your money\nback",
        "**money** **back**",
        "Money\u2011back offer",
        "Full refund if the leak returns",
        "Happy, or we refund the visit",
        "We'll beat any quote",
        "We promise a tidy job",
        "Our promise to you",
        "Covered by our 90-day promise",
        "A tidy job, we can promise you",
        "Not happy? We redo the cut",
        "Fixed right or it's free",
        "Fixed right or it\u2019s free",
        "Free re-clean if you are not happy",
        "If you're not happy, we'll put it right for free",
        "We'll make it right",
        "We won't leave until you are satisfied",
        "Not fixed? You don't pay",
        "No fix, no fee",
        "Risk-free repairs",
        "We stand behind our work",
        "We stand by every cut",
    ],
}
"""Lines that make one kind of claim each, and no other."""

OWNERSHIP = [
    "Family-run",
    "A family-run salon in Riverside",
    "Family-owned and local",
    "Locally owned",
    "An independent garage",
    "Independent and local",
]
"""Who owns the business: not one of the six kinds, so allowed for now, although
no intake field records it. To refuse these words, move this group to `REFUSED`."""

ALLOWED: dict[str, list[str]] = {
    "offers and tone": [
        "Same-day repairs across Riverside",
        "Call for a free quote",
        "Get a free, no-obligation quote",
        "Trusted, friendly, local plumber",
        "Experienced, careful and tidy",
        "Expert drain clearing",
        "Professional lawn care you can rely on",
        "Honest prices, agreed before we start",
        "Quality work at a fair price",
    ],
    "accents and quotes": [
        "Caf\u00e9 \u00d1and\u00fa, open late",
        "Ask for the \u201cbig tidy\u201d",
        'What does "price on request" mean?',
        "The owners' van and the kids' cut",
        "Open 'til late, and the kids' menu is on all day",
        "Rock 'n' roll haircuts",
        "Don't wait: we're open, and it's easy",
    ],
    "hours, prices and distances": [
        "Open 24/7, 365 days a year",
        "8:00-17:00, Mon to Fri",
        "Repairs from $45 to $1,200",
        "Three visits for $90",
        "Half of the price on the day",
        "Anywhere within 25 miles of the workshop",
        "4.5 miles & up, e.g. drains",
    ],
    "licence": [
        "Licensing questions? Ask us",
        "Do I need a permit or a licence for this work?",
        "Do I need a business licence?",
        "Bring your driver's license",
    ],
    "insurance": [
        "Do you take insurance?",
        "We accept public insurance",
        "Can you write a report for my home insurance?",
        "Is the repair covered by my insurance?",
    ],
    "cover": [
        "Full-cover gel tips",
        "Full cover nails",
        "We cover Dapplewood and Hobnail Green",
    ],
    "bonded": [
        "Bonded hair extensions, fitted by hand",
        "Extensions are bonded strand by strand",
        "Tips sized, bonded and cured",
        "Teeth bonding and whitening",
    ],
    "certificate": [
        "Gift certificates",
        "Our gift certificates never expire",
        "You get a gas safety certificate when we finish",
    ],
    "registered": [
        "Register online for a first class",
        "Is my dog registered with you?",
        "For registered patients only",
        "We use registered post for documents",
    ],
    "qualified, trained and approved": [
        "Do you qualify for a senior discount?",
        "Dog training for puppies",
        "Trained, clipped and tidy hedges",
        "Kid-approved puddings",
        "We start once you have approved the price",
        "Low-backed dresses altered",
        "Members of the gym train free on Sundays",
    ],
    "number one": [
        "A number one all over",
        "Number one on the sides, longer on top",
        "The #1 combo: burger and fries",
        "Unit #1, Tinder Yard",
        "Step #1: turn off the water",
        "Your safety is our number one priority",
    ],
    "best, favourite, top and leading": [
        "It is best to book on Fridays",
        "It's best to book ahead",
        "What's best for my hair?",
        "Which is the best service for my lawn?",
        "The best way to reach us is by phone",
        "The best tables near the window",
        "Lawns do best in spring",
        "Best in summer, with ice cream",
        "Today's best cuts of fish",
        "Chef's favourite: mushroom pie",
        "Dana's favourite cuts",
        "Book your favourite stylist",
        "Longer on top, short at the sides",
        "Top coat included",
        "Leading up to your wedding",
    ],
    "awards, winners and votes": [
        "Updos for weddings and award nights",
        "Winner winner chicken dinner",
        "Weeknight winners: pies and pasta",
        "Winning smiles start here",
        "Vote for your favourite pie on Friday",
        "The first cut of the year",
        "The busiest time of the year",
    ],
    "reviews, ratings and recommendations": [
        "Leave us a review",
        "We review your lawn plan each spring",
        "Medication reviews by appointment",
        "Booking is highly recommended on Fridays",
        "Doors rated 30 minutes for fire",
        "Weeds keep coming back?",
        "Dishes chosen by the chef",
        "We'd love to hear from customers",
    ],
    "stars": [
        "Star anise and orange cake",
        "20 star jumps to warm up",
        "Stars, stripes and hand-painted nails",
    ],
    "years": [
        "Is your boiler over 10 years old?",
        "Children aged 5 to 11 years",
        "For children under 5 years of age",
        "We suggest a service every two years",
        "Has it been two years since your last check-up?",
        "Have you been here for a cut before?",
        "Paint that lasts for 10 years",
        "Serviced once a year",
        "Tutoring for years 7 to 11",
        "Fun for all generations",
        "Cakes for a 50th anniversary",
        "New for summer 2027",
        "Since the leak started",
        "Established lawns, trees and hedges",
        "Call us in business hours",
    ],
    "counts": [
        "For groups of 10 guests or more, please call",
        "For more than ten guests, please call",
        "Tables of up to six can book online",
        "Party bookings for up to 30 children",
        "One client per stylist at a time",
        "Twelve visits a year",
        "Over 20 treatments to choose from",
        "Most jobs are done in one visit",
        "Most customers leave a side gate unlocked",
        "Two lawns mown for the price of one",
        "Ten minutes between cuts, free for regular clients.",
        "Two in one shampoo",
        "Two coats in two hours",
        "Pick two out of four sides",
    ],
    "promises, refunds and paying": [
        "As promised, we call before we arrive",
        "We cannot promise a time, but we call ahead",
        "Cancel a day ahead for a full refund",
        "Is there a refund if I cancel?",
        "Full refund if you cancel a day ahead",
        "Parking is free if the gate is open",
        "Free if you are over 65",
        "No charge if you are not at home",
        "You don't pay until the job is done",
        "We adjust the fit until you are happy",
    ],
}
"""Ordinary copy, by the claiming words it comes near."""

HELD_OUT = json.loads(
    (Path(__file__).parent / "data" / "claims" / "held_out.json").read_text(encoding="utf-8")
)
CAUGHT_AT_LEAST = 43
"""How many held-out claims were caught, of 48, in the one run made. Only ever raise it."""


@pytest.mark.parametrize(
    ("kind", "text"), [(kind, text) for kind, texts in REFUSED.items() for text in texts]
)
def test_a_claim_is_found_as_its_own_kind(kind: ClaimKind, text: str) -> None:
    assert claim_kinds(text) == (kind,)


@pytest.mark.parametrize(
    "text", [*OWNERSHIP, *(line for group in ALLOWED.values() for line in group)]
)
def test_ordinary_copy_makes_no_claim(text: str) -> None:
    assert claim_kinds(text) == ()


def test_the_kinds_are_listed_once_each_in_their_own_order() -> None:
    text = "Guaranteed. Award-winning. Licensed. Since 2009. 98%. Five stars. Licensed, insured."

    assert claim_kinds(text) == ("review", "statistic", "years", "licence", "award", "guarantee")


# The patterns


def test_every_kind_has_patterns_and_refused_lines() -> None:
    kinds = set(get_args(ClaimKind))

    assert {pattern.kind for pattern in CLAIM_PATTERNS} == kinds
    assert set(REFUSED) == kinds


def test_no_two_patterns_of_a_kind_share_a_name() -> None:
    names = [(pattern.kind, pattern.name) for pattern in CLAIM_PATTERNS]

    assert len(set(names)) == len(names)


def _id(pattern: ClaimPattern) -> str:
    return f"{pattern.kind}: {pattern.name}"


@pytest.mark.parametrize("pattern", CLAIM_PATTERNS, ids=_id)
def test_a_patterns_example_is_a_claim_of_its_kind(pattern: ClaimPattern) -> None:
    assert pattern.regex.search(pattern.example)
    assert claim_kinds(pattern.example) == (pattern.kind,)


@pytest.mark.parametrize("pattern", CLAIM_PATTERNS, ids=_id)
def test_without_any_one_pattern_a_refused_line_gets_through(
    pattern: ClaimPattern, monkeypatch: pytest.MonkeyPatch
) -> None:
    others = tuple(other for other in CLAIM_PATTERNS if other is not pattern)
    monkeypatch.setattr("taban_domain.claims.CLAIM_PATTERNS", others)

    assert any(claim_kinds(text) != (pattern.kind,) for text in REFUSED[pattern.kind])


# The held-out lines


def test_no_held_out_ordinary_line_makes_a_claim() -> None:
    assert [text for text in HELD_OUT["ordinary"] if claim_kinds(text)] == []


def test_the_held_out_claims_are_caught_at_least_as_often_as_measured() -> None:
    found = [(claim["kind"], claim_kinds(claim["text"])) for claim in HELD_OUT["claims"]]
    caught = [(kind, kinds) for kind, kinds in found if kinds]

    assert [(kind, kinds) for kind, kinds in caught if kind not in kinds] == []
    assert len(caught) >= CAUGHT_AT_LEAST


def test_the_held_out_lines_are_a_fair_batch() -> None:
    kinds = [claim["kind"] for claim in HELD_OUT["claims"]]
    lines = [claim["text"] for claim in HELD_OUT["claims"]] + HELD_OUT["ordinary"]
    tuned = {text for texts in [*REFUSED.values(), *ALLOWED.values(), OWNERSHIP] for text in texts}

    assert {kind: kinds.count(kind) for kind in get_args(ClaimKind)} == dict.fromkeys(
        get_args(ClaimKind), 8
    )
    assert len(HELD_OUT["ordinary"]) == 60
    assert len({re.sub(r"\W", "", line).casefold() for line in lines}) == 108
    assert not tuned & set(lines)
