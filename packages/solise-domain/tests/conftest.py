"""Shared fixtures for the solise-domain tests."""

import copy
from typing import Any

import pytest

_MINIMAL: dict[str, Any] = {
    "schema_version": 2,
    "business": {
        "name": "Fictional Falls Plumbing Co.",
        "trade": "plumber",
        "kind": "trade",
        "serves": "on_site",
        "tagline": "Leaks fixed, drains cleared, no fuss.",
        "about": "A fictional plumbing business used in tests.",
        "phone": "+15555550142",
        "lead_email": "leads@example.com",
        "service_areas": ["Fictional Falls"],
        "hours": {"periods": [{"day": "mon", "opens": "08:00", "closes": "17:00"}]},
    },
    "theme": {"id": "clean"},
    "primary_action": "call",
    "pages": [
        {
            "slug": "",
            "nav_label": "Home",
            "seo": {"title": "Fictional Falls Plumbing", "description": "A fictional plumber."},
            "sections": [
                {"id": "hero", "type": "hero", "layout": "centered", "heading": "Plumbing help"}
            ],
        }
    ],
}


@pytest.fixture
def site_data() -> dict[str, Any]:
    """Return a fresh, valid, minimal site file as raw data, safe to mutate."""
    return copy.deepcopy(_MINIMAL)
