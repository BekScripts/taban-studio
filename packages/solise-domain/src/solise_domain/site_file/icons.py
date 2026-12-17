"""The icons a service or a highlight may carry.

A fixed list, so the generator can only pick an icon the section library can
draw. It covers the trades, beauty, food and drink, shops, health, teaching
and the practical facts any local business states (parking, card payment,
access). The names are plain words; each is the name of a Lucide icon. The
section library holds the drawing for every name here, and a test on that
side fails if the two lists drift apart.
"""

from typing import Literal, get_args

IconName = Literal[
    "wrench",
    "droplet",
    "flame",
    "thermometer",
    "zap",
    "plug",
    "hammer",
    "paintbrush",
    "key",
    "car",
    "truck",
    "scissors",
    "sparkles",
    "leaf",
    "trees",
    "flower",
    "sun",
    "snowflake",
    "home",
    "building",
    "shield-check",
    "clock",
    "calendar-check",
    "phone",
    "map-pin",
    "star",
    "heart",
    "thumbs-up",
    "badge-check",
    "users",
    "tag",
    "receipt",
    "recycle",
    "bug",
    "wind",
    "camera",
    "package",
    "ruler",
    "lightbulb",
    "hand-coins",
    "utensils",
    "coffee",
    "pizza",
    "cake",
    "wine",
    "chef-hat",
    "soup",
    "salad",
    "ice-cream-cone",
    "store",
    "shopping-bag",
    "gift",
    "brush",
    "palette",
    "gem",
    "hand",
    "smile",
    "bath",
    "dumbbell",
    "bike",
    "paw-print",
    "baby",
    "stethoscope",
    "graduation-cap",
    "music",
    "shirt",
    "washing-machine",
    "credit-card",
    "wifi",
    "accessibility",
    "parking-circle",
]
"""The name of an icon a service item or a highlight item may show."""

ICON_NAMES: tuple[str, ...] = get_args(IconName)
"""Every icon name, in the order above."""
