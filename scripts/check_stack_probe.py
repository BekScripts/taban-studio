"""What `make stack-check` runs inside the stack's private network.

`scripts/check_stack.py` passes this file to `python -c` in a throwaway
container on the `app` network, where the team app sits, because neither the
API nor the auth gateway publishes a port. It reads one JSON object from stdin
and prints one JSON line for each check: `[name, passed, detail]`. It needs
only what the API's image has.
"""

from __future__ import annotations

import json
import socket
import sys
import time
from typing import Final

import httpx2
import jwt

API: Final = "http://api.taban.internal:8000"
AUTH: Final = "http://auth-gateway.taban.internal:8080/auth/v1"

REFUSED: Final = (
    ("POST", "/signup", 404),
    ("POST", "/recover", 404),
    ("POST", "/otp", 404),
    ("POST", "/invite", 404),
    ("GET", "/admin/users", 404),
    ("POST", "/admin/users", 404),
    ("GET", "/settings", 404),
    ("PUT", "/user", 405),
    ("GET", "/token", 405),
    ("GET", "/logout", 405),
    # Ways round an exact match.
    ("GET", "/user/../admin/users", 404),
    ("GET", "/user/%2e%2e/admin/users", 404),
    ("POST", "/token/", 404),
)
"""What the auth gateway must refuse, even with the admin token."""


def report(name: str, passed: bool, detail: object = "") -> None:
    """Print one check's result."""
    print(json.dumps([name, bool(passed), str(detail)[:300]]), flush=True)


def reachable(host: str, port: int) -> bool:
    """Whether a TCP connection to a host opens."""
    try:
        with socket.create_connection((host, port), timeout=2):
            return True
    except OSError:
        return False


def check_tokens(client: httpx2.Client, token: str, admin_key: dict[str, object]) -> None:
    """Check the published keys, the user's token, and that the API refuses HS256."""
    keys = client.get(f"{AUTH}/.well-known/jwks.json").json()["keys"]
    shown = [(key.get("kty"), key.get("alg")) for key in keys]
    report("the key set holds only the ES256 key", shown == [("EC", "ES256")], shown)
    private = [name for key in keys for name in ("d", "k") if name in key]
    report("the key set holds no private part", not private, private)

    header = jwt.get_unverified_header(token)
    signed_by = (header.get("alg"), header.get("kid"))
    report(
        "the user's token is ES256, with the key set's kid", signed_by == ("ES256", keys[0]["kid"])
    )

    claims = jwt.decode(token, options={"verify_signature": False})
    now = int(time.time())
    secret = jwt.PyJWK(admin_key).key
    forged = {
        "the user's claims signed HS256 with the admin key": jwt.encode(
            claims, secret, algorithm="HS256", headers={"kid": admin_key["kid"]}
        ),
        "the same, naming the ES256 key": jwt.encode(
            claims, secret, algorithm="HS256", headers={"kid": keys[0]["kid"]}
        ),
        "an admin token": jwt.encode(
            {"role": "service_role", "iat": now, "exp": now + 60},
            secret,
            algorithm="HS256",
            headers={"kid": admin_key["kid"]},
        ),
    }
    for name, value in forged.items():
        status = client.get(
            f"{API}/v1/me", headers={"Authorization": f"Bearer {value}"}
        ).status_code
        report(f"the API refuses {name}", status == 401, status)

    bearer = {"Authorization": f"Bearer {forged['an admin token']}"}
    wrong = []
    for method, path, expected in REFUSED:
        status = raw_status(method, "/auth/v1" + path, bearer["Authorization"])
        if status != expected:
            wrong.append(f"{method} {path}: {status}, not {expected}")
    report(f"the auth gateway refuses {len(REFUSED)} other calls", not wrong, "; ".join(wrong))


def check_rate_limit(client: httpx2.Client) -> None:
    """Check that guessing passwords is slowed down: GoTrue allows 30 at once."""
    guess = {"email": "nobody@taban.example", "password": "not-the-password"}
    answers = [
        client.post(f"{AUTH}/token", params={"grant_type": "password"}, json=guess).status_code
        for _ in range(40)
    ]
    limited = answers[0] == 400 and answers[-1] == 429
    report("guessing passwords is rate-limited", limited, answers)


def raw_status(method: str, path: str, authorization: str) -> int:
    """Send a path exactly as written: an HTTP library would tidy `..` away."""
    host = "auth-gateway.taban.internal"
    with socket.create_connection((host, 8080), timeout=5) as connection:
        connection.sendall(
            f"{method} {path} HTTP/1.1\r\nHost: {host}\r\nAuthorization: {authorization}\r\n"
            "Content-Length: 0\r\nConnection: close\r\n\r\n".encode()
        )
        answer = connection.recv(64).decode("latin-1")
    return int(answer.split(" ", 2)[1])


def check_round_trip(client: httpx2.Client, token: str, site_file: object) -> dict[str, str]:
    """Create a client and a site, save a site file, and read it back."""
    client.headers["Authorization"] = f"Bearer {token}"
    created = client.post(
        f"{API}/v1/clients", json={"name": "Fictional Falls Plumbing Co.", "business_kind": "trade"}
    )
    created.raise_for_status()
    client_id = created.json()["id"]
    site = client.post(f"{API}/v1/clients/{client_id}/sites", json={"name": "Main site"})
    site.raise_for_status()
    site_id = site.json()["id"]
    saved = client.post(
        f"{API}/v1/sites/{site_id}/versions",
        json={"base_version_id": None, "site_file": site_file},
    )
    saved.raise_for_status()
    ids = {"client": client_id, "site": site_id, "version": saved.json()["id"]}
    check_saved(client, token, site_file, ids, "the site file reads back as it was saved")
    return ids


def check_publishing_is_off(client: httpx2.Client, ids: dict[str, str]) -> None:
    """Check that a team member can publish nothing: no host is set up on the server.

    The ids that exist and the one that doesn't answer alike, so nothing was
    looked up before the refusal.
    """
    site, version = ids["site"], ids["version"]
    unknown = "00000000-0000-4000-8000-000000000000"
    calls = [
        ("POST", f"sites/{site}/versions/{version}/publishes", None),
        ("GET", f"sites/{site}/publishes", None),
        ("GET", f"sites/{unknown}/publishes", None),
        ("POST", f"sites/{site}/publishes/{unknown}/rollback", None),
        ("POST", f"sites/{site}/publishes/{unknown}/reconcile", {"accept_unknown": True}),
    ]
    wrong = []
    for method, path, body in calls:
        answer = client.request(method, f"{API}/v1/{path}", json=body)
        code = answer.json().get("code") if answer.status_code == 503 else None
        if code != "publish.not_configured":
            wrong.append(f"{method} {path}: {answer.status_code}")
    report("publishing answers 503 while no host is set up", not wrong, "; ".join(wrong))


def check_previews_are_off(client: httpx2.Client, ids: dict[str, str]) -> None:
    """Check that a team member can make no preview link: no host is set up on the server."""
    site, version = ids["site"], ids["version"]
    unknown = "00000000-0000-4000-8000-000000000000"
    calls = [
        ("POST", f"sites/{site}/versions/{version}/previews"),
        ("GET", f"sites/{site}/previews"),
        ("GET", f"sites/{unknown}/previews"),
        ("POST", f"sites/{site}/previews/{unknown}/reconcile"),
        ("POST", f"sites/{site}/previews/{unknown}/remove"),
    ]
    wrong = []
    for method, path in calls:
        answer = client.request(method, f"{API}/v1/{path}")
        code = answer.json().get("code") if answer.status_code == 503 else None
        if code != "preview.not_configured":
            wrong.append(f"{method} {path}: {answer.status_code}")
    report("preview links answer 503 while no host is set up", not wrong, "; ".join(wrong))


def check_saved(
    client: httpx2.Client, token: str, site_file: object, ids: dict[str, str], name: str
) -> None:
    """Check that the site's current version is the one saved, unchanged."""
    client.headers["Authorization"] = f"Bearer {token}"
    current = client.get(f"{API}/v1/sites/{ids['site']}").json().get("current_version") or {}
    same = current.get("id") == ids["version"] and contains(current.get("site_file"), site_file)
    report(name, same, "" if same else sorted(current))


def contains(stored: object, sent: object) -> bool:
    """Whether everything sent is in what is stored, which also holds the defaults."""
    if isinstance(sent, dict):
        return isinstance(stored, dict) and all(
            key in stored and contains(stored[key], value) for key, value in sent.items()
        )
    if isinstance(sent, list):
        return (
            isinstance(stored, list)
            and len(stored) == len(sent)
            and all(contains(a, b) for a, b in zip(stored, sent, strict=True))
        )
    return stored == sent


def main() -> int:
    """Run the checks the input asks for.

    Returns:
        The process exit code: 0 if every check could run, whatever it found.
    """
    asked = json.load(sys.stdin)
    with httpx2.Client(timeout=10) as client:
        if asked.get("add_client"):
            client.headers["Authorization"] = f"Bearer {asked['token']}"
            body = {"name": "Added After The Backup Ltd", "business_kind": "trade"}
            client.post(f"{API}/v1/clients", json=body).raise_for_status()
            return 0
        if "ids" in asked:
            name = "the site file is still there after a restart"
            check_saved(client, asked["token"], asked["site_file"], asked["ids"], name)
            return 0
        for host, port in (("db", 5432), ("auth", 9999)):
            open_ = reachable(f"{host}.taban.internal", port)
            report(f"the team app's network can't reach {host}", not open_)
        report("the team app's network can't reach the internet", not reachable("1.1.1.1", 443))
        check_tokens(client, asked["token"], asked["admin_key"])
        check_rate_limit(client)
        ids = check_round_trip(client, asked["token"], asked["site_file"])
        check_publishing_is_off(client, ids)
        check_previews_are_off(client, ids)
        print(json.dumps({"ids": ids}), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
