"""The icons a service or a highlight may carry.

A fixed list, so the generator can only pick an icon the section library can
draw. The names are plain words; each is the name of a Lucide icon. The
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
]
"""The name of an icon a service item or a highlight item may show."""

ICON_NAMES: tuple[str, ...] = get_args(IconName)
"""Every icon name, in the order above."""
