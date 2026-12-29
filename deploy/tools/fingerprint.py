"""Print what the API holds, in a form two stacks can be compared by.

Runs in a one-off container on the `app` network, where the team app sits, for
the restore tests. It signs in through the auth gateway as a team member, so a
match also proves that the restored accounts still work. Reads one JSON object
from stdin, `{"email", "password"}`, and prints one: every client's name, and
a SHA-256 of every site version's file, by id.
"""

from __future__ import annotations

import hashlib
import json
import sys
from typing import Any, Final

import httpx2

API: Final = "http://api.taban.internal:8000/v1"
TOKEN_URL: Final = "http://auth-gateway.taban.internal:8080/auth/v1/token"  # noqa: S105 — a URL
STATUSES: Final = ("lead", "active", "archived")
PAGE: Final = 200

Param = str | int | list[str]


def digest(site_file: object) -> str:
    """Hash a site file, whatever order its keys are in."""
    text = json.dumps(site_file, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(text.encode()).hexdigest()


def read(client: httpx2.Client, path: str, **params: Param) -> dict[str, Any]:
    """Read one JSON object from the API."""
    answer = client.get(f"{API}{path}", params=params)
    answer.raise_for_status()
    body: dict[str, Any] = answer.json()
    return body


def versions_of(client: httpx2.Client, site_id: str) -> dict[str, str]:
    """Hash every version of a site, by version id."""
    found: dict[str, str] = {}
    before: dict[str, int] = {}
    while True:
        page = read(client, f"/sites/{site_id}/versions", limit=PAGE, **before)
        for item in page["items"]:
            version = read(client, f"/sites/{site_id}/versions/{item['id']}")
            found[item["id"]] = digest(version["site_file"])
        if not page["has_more"]:
            return found
        before = {"before": page["items"][-1]["number"]}


def fingerprint(client: httpx2.Client) -> dict[str, dict[str, str]]:
    """Read everything.

    Args:
        client: A client that carries a team member's token.

    Returns:
        Client names, site names and version hashes, each by id.
    """
    clients = read(client, "/clients", status=list(STATUSES))["items"]
    sites = {
        site["id"]: site["name"]
        for found in clients
        for site in read(client, f"/clients/{found['id']}")["sites"]
    }
    return {
        "clients": {found["id"]: found["name"] for found in clients},
        "sites": sites,
        "versions": {
            key: value for site_id in sites for key, value in versions_of(client, site_id).items()
        },
    }


def main() -> int:
    """Sign in, read everything and print it.

    Returns:
        The process exit code.
    """
    given = json.load(sys.stdin)
    with httpx2.Client(timeout=30) as client:
        signed_in = client.post(
            TOKEN_URL,
            params={"grant_type": "password"},
            json={"email": given["email"], "password": given["password"]},
        )
        if not signed_in.is_success:
            sys.stderr.write(f"fingerprint: the sign-in was refused ({signed_in.status_code}).\n")
            return 1
        client.headers["Authorization"] = f"Bearer {signed_in.json()['access_token']}"
        try:
            found = fingerprint(client)
        except httpx2.HTTPStatusError as error:
            sys.stderr.write(f"fingerprint: the API answered {error.response.status_code}.\n")
            return 1
    sys.stdout.write(json.dumps(found) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
