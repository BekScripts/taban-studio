"""The profiles: one for every kind of business, as plain data.

Each is checked against the schema and the catalogues by the package's tests.
Changing a profile changes what generation plans for that kind; the honesty
rules in `SECTION_NEEDS` and `ACTION_NEEDS` apply whatever is written here.
"""

from collections.abc import Mapping
from types import MappingProxyType

from taban_domain.profiles.model import PageSlot, Profile, SectionSlot
from taban_domain.site_file.business import BusinessKind

_TRADE = Profile(
    kind="trade",
    pages=(
        PageSlot(
            "",
            "Say what they fix and where, and get the visitor to call or ask for a quote.",
            (
                SectionSlot("hero", ("cover", "split", "centered")),
                SectionSlot("highlights", ("strip", "cards")),
                SectionSlot("services", ("grid", "list", "tiles")),
                SectionSlot("video", ("wide", "split")),
                SectionSlot("before_after", ("side_by_side", "wipe")),
                SectionSlot("about", ("split", "stacked", "overlap")),
                SectionSlot("reviews", ("carousel", "grid", "featured")),
                SectionSlot("gallery", ("grid", "masonry")),
                SectionSlot("cta_band", ("full_width", "split", "inset")),
            ),
        ),
        PageSlot(
            "services",
            "Each service in more detail, and the questions customers ask.",
            (
                SectionSlot("hero", ("centered", "split")),
                SectionSlot("services", ("list", "grid")),
                SectionSlot("faq", ("accordion", "two_column")),
                SectionSlot("cta_band", ("inset", "full_width")),
            ),
        ),
        PageSlot(
            "contact",
            "Ask for a quote, and see where and when they work.",
            (
                SectionSlot("service_area_hours", ("side_by_side", "stacked")),
                SectionSlot("quote_form", ("split", "centered")),
                SectionSlot("location", ("card", "split")),
            ),
        ),
    ),
    themes=("bold", "clean", "warm"),
    palettes=("signal", "harbour", "honey", "moss"),
    actions=("call", "quote"),
    tone=(
        "Practical, no jargon.",
        "Plain and direct: what they fix and where they work.",
        "Reassuring, never pushy; no promise the intake doesn't make.",
    ),
    ask_for=(
        "business.service_areas",
        "contact.phone",
        "hours",
        "services",
        "contact.lead_email",
    ),
)

_HOME_SERVICES = Profile(
    kind="home_services",
    pages=(
        PageSlot(
            "",
            "Show the work and where they do it, and get the visitor to ask for a quote.",
            (
                SectionSlot("hero", ("centered", "cover", "split")),
                SectionSlot("highlights", ("strip", "cards")),
                SectionSlot("services", ("grid", "tiles", "list")),
                SectionSlot("before_after", ("side_by_side", "wipe")),
                SectionSlot("about", ("overlap", "split", "stacked")),
                SectionSlot("gallery", ("grid", "masonry")),
                SectionSlot("reviews", ("featured", "carousel", "grid")),
                SectionSlot("cta_band", ("split", "full_width", "inset")),
            ),
        ),
        PageSlot(
            "quote",
            "Ask for a quote or book, and see where and when they work.",
            (
                SectionSlot("quote_form", ("centered", "split")),
                SectionSlot("booking", ("button", "embed")),
                SectionSlot("service_area_hours", ("side_by_side", "stacked")),
                SectionSlot("location", ("card", "split")),
                SectionSlot("faq", ("accordion", "two_column")),
            ),
        ),
    ),
    themes=("clean", "warm", "soft"),
    palettes=("moss", "mint", "sage", "harbour"),
    actions=("quote", "call", "booking"),
    tone=(
        "Friendly and practical.",
        "Show the work; say plainly where they go.",
        "No promise of results the intake doesn't make.",
    ),
    ask_for=(
        "business.service_areas",
        "services",
        "contact.lead_email",
        "contact.phone",
        "hours",
    ),
)

_BEAUTY = Profile(
    kind="beauty",
    pages=(
        PageSlot(
            "",
            "Show the services and the people, and get the visitor to book.",
            (
                SectionSlot("hero", ("split", "cover", "centered")),
                SectionSlot("services", ("tiles", "grid", "list")),
                SectionSlot("video", ("split", "wide")),
                SectionSlot("before_after", ("wipe", "side_by_side")),
                SectionSlot("team", ("grid", "list")),
                SectionSlot("reviews", ("carousel", "grid", "featured")),
                SectionSlot("gallery", ("grid", "masonry")),
                SectionSlot("booking", ("button", "embed")),
                SectionSlot("cta_band", ("inset", "full_width", "split")),
            ),
        ),
        PageSlot(
            "prices",
            "Every treatment with its price, as the business gives them.",
            (
                SectionSlot("hero", ("centered", "split")),
                SectionSlot("price_list", ("cards", "columns")),
            ),
        ),
        PageSlot(
            "visit",
            "Where to find them, when they're open, and how to book.",
            (
                SectionSlot("location", ("card", "split")),
                SectionSlot("service_area_hours", ("stacked", "side_by_side")),
                SectionSlot("booking", ("embed", "button")),
                SectionSlot("faq", ("accordion", "two_column")),
            ),
        ),
    ),
    themes=("soft", "editorial", "warm"),
    palettes=("plum", "candy", "noir", "clay"),
    actions=("booking", "call"),
    tone=(
        "Warm and short.",
        "Personal: the people and the care.",
        "No claims about results.",
    ),
    ask_for=(
        "contact.booking_url",
        "services.*.price",
        "hours",
        "business.address",
        "contact.phone",
    ),
)

_WELLNESS = Profile(
    kind="wellness",
    pages=(
        PageSlot(
            "",
            "Say what they offer and how it feels, and get the visitor to book.",
            (
                SectionSlot("hero", ("split", "centered", "cover")),
                SectionSlot("services", ("grid", "list", "tiles")),
                SectionSlot("about", ("split", "stacked", "overlap")),
                SectionSlot("team", ("grid", "list")),
                SectionSlot("reviews", ("grid", "carousel", "featured")),
                SectionSlot("gallery", ("masonry", "grid")),
                SectionSlot("booking", ("button", "embed")),
                SectionSlot("cta_band", ("inset", "full_width", "split")),
            ),
        ),
        PageSlot(
            "prices",
            "Every treatment or class with its price, as the business gives them.",
            (
                SectionSlot("hero", ("centered", "split")),
                SectionSlot("price_list", ("cards", "columns")),
            ),
        ),
        PageSlot(
            "visit",
            "Where to find them, when they're open, and how to book.",
            (
                SectionSlot("location", ("card", "split")),
                SectionSlot("service_area_hours", ("stacked", "side_by_side")),
                SectionSlot("booking", ("embed", "button")),
                SectionSlot("faq", ("accordion", "two_column")),
            ),
        ),
    ),
    themes=("soft", "clean", "warm"),
    palettes=("sage", "clay", "plum", "mint"),
    actions=("booking", "call"),
    tone=(
        "Calm and unhurried.",
        "Plain words; no health claims.",
        "Welcoming, never pushy.",
    ),
    ask_for=(
        "contact.booking_url",
        "services.*.price",
        "hours",
        "business.address",
        "contact.phone",
    ),
)

_FOOD = Profile(
    kind="food",
    pages=(
        PageSlot(
            "",
            "Show the food and the place, and get the visitor to order, book or visit.",
            (
                SectionSlot("hero", ("cover", "split", "centered")),
                SectionSlot("highlights", ("strip", "cards")),
                SectionSlot("about", ("split", "stacked", "overlap")),
                SectionSlot("reviews", ("featured", "carousel", "grid")),
                SectionSlot("gallery", ("masonry", "grid")),
                SectionSlot("location", ("card", "split")),
                SectionSlot("cta_band", ("split", "full_width", "inset")),
            ),
        ),
        PageSlot(
            "menu",
            "The menu with its prices, as the business gives them.",
            (
                SectionSlot("hero", ("centered", "split")),
                SectionSlot("price_list", ("columns", "cards")),
            ),
        ),
        PageSlot(
            "visit",
            "Where to find them, when they're open, and how to book a table.",
            (
                SectionSlot("location", ("card", "split")),
                SectionSlot("service_area_hours", ("stacked", "side_by_side")),
                SectionSlot("booking", ("button", "embed")),
                SectionSlot("faq", ("accordion", "two_column")),
            ),
        ),
    ),
    themes=("rich", "warm", "editorial", "bold"),
    palettes=("terracotta", "honey", "noir", "moss"),
    actions=("order", "booking", "call"),
    tone=(
        "Warm and appetising, never over the top.",
        "Short.",
        "The food and the place, in plain words.",
    ),
    ask_for=(
        "services.*.price",
        "hours",
        "business.address",
        "contact.order_url",
        "contact.booking_url",
    ),
)

_FITNESS = Profile(
    kind="fitness",
    pages=(
        PageSlot(
            "",
            "Show the classes or training and the coaches, and get the visitor to book.",
            (
                SectionSlot("hero", ("cover", "split", "centered")),
                SectionSlot("highlights", ("cards", "strip")),
                SectionSlot("services", ("grid", "tiles", "list")),
                SectionSlot("video", ("wide", "split")),
                SectionSlot("team", ("grid", "list")),
                SectionSlot("reviews", ("carousel", "grid", "featured")),
                SectionSlot("gallery", ("grid", "masonry")),
                SectionSlot("cta_band", ("full_width", "split", "inset")),
            ),
        ),
        PageSlot(
            "prices",
            "Memberships, passes and sessions with their prices, as the business gives them.",
            (
                SectionSlot("hero", ("centered", "split")),
                SectionSlot("price_list", ("cards", "columns")),
            ),
        ),
        PageSlot(
            "visit",
            "Where to find them, when they're open, and how to book.",
            (
                SectionSlot("location", ("card", "split")),
                SectionSlot("service_area_hours", ("side_by_side", "stacked")),
                SectionSlot("booking", ("embed", "button")),
                SectionSlot("faq", ("accordion", "two_column")),
            ),
        ),
    ),
    themes=("bold", "clean"),
    palettes=("signal", "mint", "noir", "harbour"),
    actions=("booking", "call"),
    tone=(
        "Energetic but plain.",
        "Encouraging; no claims about bodies or results.",
    ),
    ask_for=(
        "services",
        "services.*.price",
        "hours",
        "contact.booking_url",
        "business.address",
    ),
)

_HEALTH = Profile(
    kind="health",
    pages=(
        PageSlot(
            "",
            "Say what they treat and who sees you, and get the visitor to book or call.",
            (
                SectionSlot("hero", ("split", "centered", "cover")),
                SectionSlot("services", ("list", "grid", "tiles")),
                SectionSlot("about", ("split", "stacked", "overlap")),
                SectionSlot("team", ("grid", "list")),
                SectionSlot("highlights", ("cards", "strip")),
                SectionSlot("reviews", ("grid", "carousel", "featured")),
                SectionSlot("booking", ("button", "embed")),
                SectionSlot("cta_band", ("inset", "full_width", "split")),
            ),
        ),
        PageSlot(
            "visit",
            "Where to find them, when they're open, and how to book.",
            (
                SectionSlot("location", ("card", "split")),
                SectionSlot("service_area_hours", ("side_by_side", "stacked")),
                SectionSlot("booking", ("embed", "button")),
                SectionSlot("faq", ("accordion", "two_column")),
            ),
        ),
    ),
    themes=("clean", "soft"),
    palettes=("clinic", "harbour", "sage", "mint"),
    actions=("booking", "call"),
    tone=(
        "Calm, clear and reassuring.",
        "No medical claims or outcomes.",
        "Plain words, not clinical jargon.",
    ),
    ask_for=(
        "services",
        "hours",
        "business.address",
        "contact.booking_url",
        "contact.phone",
    ),
)

_AUTO = Profile(
    kind="auto",
    pages=(
        PageSlot(
            "",
            "Say what they do to vehicles, and get the visitor to call or ask for a quote.",
            (
                SectionSlot("hero", ("cover", "split", "centered")),
                SectionSlot("highlights", ("strip", "cards")),
                SectionSlot("services", ("grid", "list", "tiles")),
                SectionSlot("before_after", ("side_by_side", "wipe")),
                SectionSlot("about", ("split", "stacked", "overlap")),
                SectionSlot("reviews", ("carousel", "grid", "featured")),
                SectionSlot("gallery", ("grid", "masonry")),
                SectionSlot("cta_band", ("full_width", "split", "inset")),
            ),
        ),
        PageSlot(
            "services",
            "Each service in more detail, with prices where the business gives them.",
            (
                SectionSlot("hero", ("centered", "split")),
                SectionSlot("services", ("list", "grid")),
                SectionSlot("price_list", ("columns", "cards")),
                SectionSlot("faq", ("accordion", "two_column")),
            ),
        ),
        PageSlot(
            "contact",
            "Ask for a quote or book, and see where and when they work.",
            (
                SectionSlot("quote_form", ("split", "centered")),
                SectionSlot("booking", ("button", "embed")),
                SectionSlot("location", ("card", "split")),
                SectionSlot("service_area_hours", ("side_by_side", "stacked")),
            ),
        ),
    ),
    themes=("bold", "clean"),
    palettes=("signal", "harbour", "noir"),
    actions=("call", "quote", "booking"),
    tone=(
        "Straightforward, no jargon.",
        "Honest about what they do; no promises the intake doesn't make.",
    ),
    ask_for=(
        "services",
        "contact.phone",
        "hours",
        "business.address",
        "contact.lead_email",
    ),
)

_RETAIL = Profile(
    kind="retail",
    pages=(
        PageSlot(
            "",
            "Show the shop and what's in it, and get the visitor to order or visit.",
            (
                SectionSlot("hero", ("cover", "split", "centered")),
                SectionSlot("highlights", ("strip", "cards")),
                SectionSlot("about", ("split", "stacked", "overlap")),
                SectionSlot("services", ("tiles", "grid", "list")),
                SectionSlot("gallery", ("masonry", "grid")),
                SectionSlot("reviews", ("featured", "carousel", "grid")),
                SectionSlot("location", ("card", "split")),
                SectionSlot("cta_band", ("split", "inset", "full_width")),
            ),
        ),
        PageSlot(
            "visit",
            "Where to find the shop, and when it's open.",
            (
                SectionSlot("location", ("card", "split")),
                SectionSlot("service_area_hours", ("side_by_side", "stacked")),
                SectionSlot("faq", ("accordion", "two_column")),
            ),
        ),
    ),
    themes=("editorial", "warm", "clean"),
    palettes=("terracotta", "noir", "sage", "candy"),
    actions=("order", "call"),
    tone=(
        "Friendly and local.",
        "The shop and what's in it, in plain words.",
    ),
    ask_for=(
        "hours",
        "business.address",
        "contact.order_url",
        "services",
        "contact.phone",
    ),
)

_EDUCATION = Profile(
    kind="education",
    pages=(
        PageSlot(
            "",
            "Say what they teach and who teaches it, and get the visitor to book or ask.",
            (
                SectionSlot("hero", ("split", "centered", "cover")),
                SectionSlot("services", ("list", "grid", "tiles")),
                SectionSlot("about", ("split", "stacked", "overlap")),
                SectionSlot("team", ("grid", "list")),
                SectionSlot("highlights", ("cards", "strip")),
                SectionSlot("reviews", ("grid", "carousel", "featured")),
                SectionSlot("cta_band", ("inset", "full_width", "split")),
            ),
        ),
        PageSlot(
            "prices",
            "Lessons and courses with their prices, as the business gives them.",
            (
                SectionSlot("hero", ("centered", "split")),
                SectionSlot("price_list", ("cards", "columns")),
            ),
        ),
        PageSlot(
            "contact",
            "Book or ask a question, and see where and when they teach.",
            (
                SectionSlot("quote_form", ("centered", "split")),
                SectionSlot("booking", ("button", "embed")),
                SectionSlot("location", ("card", "split")),
                SectionSlot("service_area_hours", ("stacked", "side_by_side")),
                SectionSlot("faq", ("accordion", "two_column")),
            ),
        ),
    ),
    themes=("clean", "soft", "warm"),
    palettes=("harbour", "mint", "sage", "candy"),
    actions=("booking", "quote", "call"),
    tone=(
        "Clear and encouraging.",
        "No promises of results or grades.",
    ),
    ask_for=(
        "services",
        "services.*.price",
        "contact.booking_url",
        "contact.lead_email",
        "hours",
    ),
)

_PET_CARE = Profile(
    kind="pet_care",
    pages=(
        PageSlot(
            "",
            "Show the care and the people, and get the visitor to book.",
            (
                SectionSlot("hero", ("split", "cover", "centered")),
                SectionSlot("services", ("tiles", "grid", "list")),
                SectionSlot("before_after", ("side_by_side", "wipe")),
                SectionSlot("team", ("grid", "list")),
                SectionSlot("reviews", ("carousel", "grid", "featured")),
                SectionSlot("gallery", ("masonry", "grid")),
                SectionSlot("cta_band", ("inset", "full_width", "split")),
            ),
        ),
        PageSlot(
            "prices",
            "Every service with its price, as the business gives them.",
            (
                SectionSlot("hero", ("centered", "split")),
                SectionSlot("price_list", ("cards", "columns")),
            ),
        ),
        PageSlot(
            "visit",
            "Where to find them or where they go, when, and how to book.",
            (
                SectionSlot("location", ("card", "split")),
                SectionSlot("service_area_hours", ("side_by_side", "stacked")),
                SectionSlot("booking", ("embed", "button")),
                SectionSlot("faq", ("accordion", "two_column")),
            ),
        ),
    ),
    themes=("soft", "warm", "clean"),
    palettes=("candy", "honey", "mint", "clay"),
    actions=("booking", "call"),
    tone=(
        "Warm and friendly.",
        "The animal's care first.",
        "No promises about behaviour or health.",
    ),
    ask_for=(
        "services",
        "services.*.price",
        "contact.booking_url",
        "hours",
        "business.service_areas",
    ),
)

_OTHER = Profile(
    kind="other",
    pages=(
        PageSlot(
            "",
            "Say what the business does and where, and get the visitor to get in touch.",
            (
                SectionSlot("hero", ("centered", "split", "cover")),
                SectionSlot("highlights", ("strip", "cards")),
                SectionSlot("services", ("grid", "list", "tiles")),
                SectionSlot("about", ("split", "stacked", "overlap")),
                SectionSlot("reviews", ("carousel", "grid", "featured")),
                SectionSlot("gallery", ("grid", "masonry")),
                SectionSlot("cta_band", ("full_width", "inset", "split")),
            ),
        ),
        PageSlot(
            "contact",
            "Get in touch or book, and see where and when they work.",
            (
                SectionSlot("quote_form", ("split", "centered")),
                SectionSlot("booking", ("button", "embed")),
                SectionSlot("location", ("card", "split")),
                SectionSlot("service_area_hours", ("side_by_side", "stacked")),
                SectionSlot("faq", ("accordion", "two_column")),
            ),
        ),
    ),
    themes=("clean", "warm", "soft"),
    palettes=("harbour", "sage", "terracotta"),
    actions=("call", "quote", "booking"),
    tone=(
        "Plain and friendly.",
        "Short sentences.",
    ),
    ask_for=(
        "services",
        "contact.phone",
        "contact.lead_email",
        "hours",
        "business.service_areas",
    ),
)

PROFILES: Mapping[BusinessKind, Profile] = MappingProxyType(
    {
        profile.kind: profile
        for profile in (
            _TRADE,
            _HOME_SERVICES,
            _BEAUTY,
            _WELLNESS,
            _FOOD,
            _FITNESS,
            _HEALTH,
            _AUTO,
            _RETAIL,
            _EDUCATION,
            _PET_CARE,
            _OTHER,
        )
    }
)
"""Every kind of business's profile, keyed by its kind."""
