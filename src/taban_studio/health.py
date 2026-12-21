"""Liveness check for the API.

`GET /health` answers without a login so a load balancer or uptime monitor can
poll it. It reports only that the process is serving requests; it checks no
downstream dependency.
"""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel

router = APIRouter(tags=["health"])


class HealthStatus(BaseModel):
    """Body of a successful health check."""

    status: Literal["ok"] = "ok"


@router.get(
    "/health",
    summary="Liveness check",
    description="Answers 200 while the API is serving requests. Needs no sign-in.",
)
def health() -> HealthStatus:
    """Report that the API is up.

    Returns:
        A body of `{"status": "ok"}`, always with HTTP 200.
    """
    return HealthStatus()
