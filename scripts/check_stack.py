"""Prove the home server's stack works, on this computer (`make stack-check`).

Runs the real `deploy/stack.py`, with the real images and settings, as two other
Compose projects (`taban-studio-check-running` and `taban-studio-check-backups`)
side by side, with throwaway secrets in `.local/stack/`, and fictional data.

This computer has no tailnet. The real `tailscale` container runs, with its own
user, limits and state, but on no network that leaves the stack and with no
auth key, so it waits to sign in. In place of its Tailscale Serve, a front door
made only here (`front-door`, nginx) passes a free port on 127.0.0.1 to the team
app. The team app is told it is `https://taban.check.invalid`, a name like the
server's. Then it checks that:

- every service becomes healthy, no service publishes a port, and the server's
  commands refuse a stack that does, as this one does with its front door;
- the team app is on internal networks only, and the tailnet machine runs as
  its own user and keeps its state in its own folder;
- a write from another site's page is refused;
- a form posted to a server action through the front door works with the
  team app's own origin, and is refused from another app's page; a forged
  `X-Forwarded-Host` changes nothing;
- someone can sign in through the team app and the real Supabase Auth;
- tokens, the key set and the auth gateway behave as ADR 0023 says;
- a client, a site and a site file survive a round trip through the API;
- the API won't start as the owner role or as a superuser;
- stopping the stack shuts the database down cleanly, and everything comes
  back, also when the containers start in the wrong order, as after a reboot;
- a backup restores into a second, new stack with other secrets, and into this
  one, with the same clients, sites and site files, and the same accounts; and
  a backup that can't be restored is never kept;
- no secret is in any log or in what `docker inspect` shows.

It isn't part of `make check`: it needs Docker, and takes a few minutes. It
removes its containers, networks, volumes and secrets when it ends, and what a
killed run left behind when it starts; it keeps the images, tagged `check`, so
the next run is quick. It never touches another Compose project.

Usage:
    uv run scripts/check_stack.py [--part running|backups] [--keep]
"""

from __future__ import annotations

import argparse
import base64
import contextlib
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from html.parser import HTMLParser
from pathlib import Path
from typing import TYPE_CHECKING, Final

import httpx2

ROOT: Final = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "deploy"))

import stack as server  # noqa: E402 — deploy/ is not a package
from backups import Backups, describe  # noqa: E402
from common import StackError, read_env  # noqa: E402

if TYPE_CHECKING:
    from collections.abc import Callable

PREFIX: Final = "taban-studio-check"
FOLDER: Final = ROOT / ".local" / "stack"
EMAIL: Final = "stack-check@taban.example"
SITE_FILE: Final = ROOT / "contracts" / "examples" / "valid" / "full.json"
SESSION_COOKIE: Final = "__Host-taban-session"
INTERNAL_NETWORKS: Final = ("db-auth", "db-api", "auth-admin", "app", "front")
ORIGIN: Final = "https://taban.check.invalid"
"""The team app's address as its browser sees it: https, and its own name."""
OTHER_SITE: Final = "https://server.check.invalid"
"""Another app's page, under the same site as the team app, as on the server."""
SETTLE_SECONDS: Final = 120

OPEN_HBA: Final = """\
local all all trust
host  all all samenet scram-sha-256
"""
"""A pg_hba.conf that lets a superuser in, to prove the API refuses it itself."""

FRONT_DOOR: Final = """\
# Made by scripts/check_stack.py, and never deployed: it stands in for
# Tailscale Serve, which passes every request to the team app.
worker_processes 1;
pid /tmp/nginx.pid;
error_log /dev/stderr warn;

events {
    worker_connections 64;
}

http {
    client_body_temp_path /tmp/client;
    proxy_temp_path /tmp/proxy;
    fastcgi_temp_path /tmp/fastcgi;
    uwsgi_temp_path /tmp/uwsgi;
    scgi_temp_path /tmp/scgi;
    access_log off;
    # Asked again, so the team app is found after it restarts with a new address.
    resolver 127.0.0.11 valid=5s ipv6=off;

    server {
        listen 8080;
        set $studio http://studio.taban.internal:3000;

        location / {
            proxy_pass $studio;
            proxy_set_header Host HOST;
        }
    }
}
"""

STAND_INS: Final = """\
# Made by scripts/check_stack.py, and never deployed.
services:
  tailscale:
    environment:
      TS_AUTHKEY: ""
    # No way out of the stack: it never reaches Tailscale from here.
    networks: !override
      front: {}
    healthcheck:
      test:
        - CMD-SHELL
        - tailscale --socket=/tmp/tailscaled.sock status --json | grep -q '"NeedsLogin"'
  front-door:
    image: IMAGE
    user: "10006:10006"
    read_only: true
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    entrypoint: ["nginx", "-c", "/etc/taban/front-door.conf", "-g", "daemon off;"]
    volumes: ["CONF:/etc/taban/front-door.conf:ro"]
    tmpfs: ["/tmp:size=8m,mode=1777"]
    networks: { front: {}, check-door: {} }
    ports: ["127.0.0.1:PORT:8080"]
    depends_on: { studio: { condition: service_healthy } }
    healthcheck:
      test: ["CMD", "wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/robots.txt"]
      interval: 5s
      timeout: 5s
      retries: 10
      start_period: 15s
      start_interval: 1s
    mem_limit: 64m
    cpus: 0.25
    pids_limit: 32
networks:
  check-door: {}
"""
"""What stands in for the tailnet. YAML, not JSON: only YAML can say !override."""


def docker(*arguments: str, stdin: str | None = None, check: bool = True) -> str:
    """Run a docker command and return its output, both streams together."""
    return subprocess.run(  # noqa: S603 — docker, no shell
        ["docker", *arguments],  # noqa: S607 — docker from PATH
        check=check,
        input=stdin,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        timeout=180,
    ).stdout


def free_port() -> int:
    """Return a TCP port on 127.0.0.1 that nothing is using right now."""
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return int(probe.getsockname()[1])


@dataclass
class Checker:
    """One run: the stack, and what was found.

    Attributes:
        stack: The stack under test.
        port: The front door's port on 127.0.0.1.
        password: The fictional user's password.
        failed: The names of the checks that failed.
        count: How many checks ran.
    """

    stack: server.Stack
    port: int
    password: str = field(default_factory=lambda: secrets.token_urlsafe(18), repr=False)
    failed: list[str] = field(default_factory=list)
    count: int = 0

    @property
    def project(self) -> str:
        """The Compose project's name."""
        return self.stack.project

    @property
    def config(self) -> Path:
        """The folder with this run's settings, secrets and backups."""
        return self.stack.config

    @property
    def address(self) -> str:
        """Where this computer reaches the team app: the front door."""
        return f"http://127.0.0.1:{self.port}"

    def check(self, name: str, passed: bool, detail: object = "") -> None:
        """Record and print one check."""
        self.count += 1
        if not passed:
            self.failed.append(name)
        shown = "" if passed or not detail else f": {detail}"
        print(f"  {'ok  ' if passed else 'FAIL'} {name}{shown}", flush=True)

    def container(self, service: str) -> str:
        """Return a service's container id."""
        return self.stack.compose("ps", "--all", "--quiet", service, capture=True).stdout.strip()

    def logs(self, service: str) -> str:
        """Return everything a service's container has logged."""
        return docker("logs", self.container(service))

    # --- the checks ------------------------------------------------------------------

    def sign_in(self, name: str) -> str:
        """Sign in as a browser does, load the home page, and return the access token."""
        with httpx2.Client(base_url=self.address, timeout=20) as browser:
            answer = browser.post(
                "/auth/sign-in",
                data={"email": EMAIL, "password": self.password},
                headers={"Origin": ORIGIN},
            )
            lines = answer.headers.get_list("set-cookie")
            pairs = [line.split(";", 1)[0].split("=", 1) for line in lines]
            cookies = {key: value for key, value in pairs if value}
            # Sent by hand: a client that follows the rules keeps a Secure,
            # __Host- cookie from plain http, and only a browser trusts loopback.
            header = "; ".join(f"{key}={value}" for key, value in cookies.items())
            home = browser.get("/", headers={"Cookie": header})
        landed = home.status_code == 200 and EMAIL in home.text
        self.check(name, landed, f"sign-in {answer.status_code}, home {home.status_code}")
        flags = ("httponly", "secure", "samesite=lax", "path=/")
        strict = bool(lines) and all(flag in line.lower() for line in lines for flag in flags)
        self.check("its cookies are httpOnly, Secure, SameSite=Lax", strict, len(lines))
        return self._access_token(cookies)

    @staticmethod
    def _access_token(cookies: dict[str, str]) -> str:
        names = sorted(
            (name for name in cookies if name.startswith(SESSION_COOKIE)),
            key=lambda name: int(name.rpartition(".")[2]) if "." in name else 0,
        )
        value = "".join(cookies[name] for name in names).removeprefix("base64-")
        session = json.loads(base64.urlsafe_b64decode(value + "=" * (-len(value) % 4)))
        return str(session["access_token"])

    def probe(self, asked: dict[str, object]) -> dict[str, str]:
        """Run the checks that need the private network, in a container on it."""
        program = (ROOT / "scripts" / "check_stack_probe.py").read_text(encoding="utf-8")
        output = docker(
            *("run", "--rm", "--interactive", "--network", f"{self.project}_app"),
            *(self.stack.api_image, "python", "-c", program),
            stdin=json.dumps(asked),
            check=False,
        )
        if asked.get("add_client"):
            return {}
        ids: dict[str, str] = {}
        finished = False
        for line in output.splitlines():
            try:
                found = json.loads(line)
            except ValueError:
                continue
            if isinstance(found, list):
                self.check(*found)
                finished = True
            else:
                ids = found["ids"]
        if "Traceback" in output or not finished:
            self.check("the network probe ran", False, output[-1500:])
        return ids

    def bindings(self, service: str) -> set[tuple[str, str]]:
        """Every address and port a service's container is published on."""
        found = json.loads(docker("inspect", self.container(service)))[0]
        return {
            (binding["HostIp"], binding["HostPort"])
            for ports in (found["NetworkSettings"]["Ports"] or {}).values()
            for binding in ports or []
        }

    def check_containers(self) -> None:
        """Check ports, networks, privileges and limits as Docker runs them, not as written."""
        published = {}
        loose = []
        for service in server.SERVICES:
            found = json.loads(docker("inspect", self.container(service)))[0]
            host = found["HostConfig"]
            bindings = self.bindings(service)
            if bindings:
                published[service] = bindings
            sockets = [m for m in found["Mounts"] if "docker.sock" in m["Source"]]
            root = found["Config"]["User"].split(":")[0] in ("", "0", "root")
            capabilities = host["CapDrop"] != ["ALL"] or host["CapAdd"]
            unlimited = not (host["Memory"] and host["NanoCpus"] and host["PidsLimit"])
            writable = not host["ReadonlyRootfs"]
            if host["Privileged"] or sockets or root or capabilities or unlimited or writable:
                loose.append(service)
        self.check("no service publishes a port", not published, published)
        door = self.bindings("front-door")
        expected = {("127.0.0.1", str(self.port))}
        self.check("only this check's front door is published, on 127.0.0.1", door == expected)
        try:
            self.stack.require_nothing_published()
            refused = False
        except StackError:
            refused = True
        self.check("the server's commands refuse a stack that publishes a port", refused)
        self.check("no container is root, privileged, writable or unlimited", not loose, loose)
        networks = [f"{self.project}_{name}" for name in INTERNAL_NETWORKS]
        internal = docker("network", "inspect", "--format", "{{.Internal}}", *networks).split()
        expected_internal = ["true"] * len(networks)
        self.check("every network but edge and backup is internal", internal == expected_internal)
        names = "{{range $name, $_ := .NetworkSettings.Networks}}{{$name}} {{end}}"
        joined = docker("inspect", "--format", names, self.container("studio")).split()
        on = sorted(name.removeprefix(f"{self.project}_") for name in joined)
        self.check("the team app is on internal networks only", on == ["app", "front"], on)

    def check_tailnet_machine(self) -> None:
        """Check the tailnet machine as far as this computer can: it has no tailnet."""
        user = self.stack.compose(
            "exec", "--no-TTY", "tailscale", "id", "-u", capture=True, stdin=""
        ).stdout.strip()
        kept = (self.stack.state / "tailscale" / "tailscaled.state").is_file()
        self.check("the tailnet machine runs as its own user", user == "10005", user)
        self.check("it keeps its state in its own folder", kept)
        joined, line = self.stack.tailnet()
        waiting = (joined, line) == (False, "not signed in (NeedsLogin)")
        self.check("server-status asks the machine, and sees it isn't signed in", waiting, line)

    def _signed_in_cookies(self, browser: httpx2.Client) -> str:
        """Sign in through the front door and return the session's cookie header."""
        answer = browser.post(
            "/auth/sign-in",
            data={"email": EMAIL, "password": self.password},
            headers={"Origin": ORIGIN},
        )
        lines = answer.headers.get_list("set-cookie")
        pairs = [line.split(";", 1)[0].split("=", 1) for line in lines]
        return "; ".join(f"{key}={value}" for key, value in pairs if value)

    def check_form_action(self) -> None:
        """Check a server action through the front door, from the app and from elsewhere.

        Next.js refuses an action whose `Origin` isn't the host it is told it
        is; behind the front door the team app is reached under another name,
        so the proxy tells it `STUDIO_ORIGIN`'s host. Posted as a browser with
        JavaScript off posts the new-client form.
        """
        with httpx2.Client(base_url=self.address, timeout=20) as browser:
            cookie = self._signed_in_cookies(browser)
            page = browser.get("/clients/new", headers={"Cookie": cookie})
            hidden = _HiddenFields()
            hidden.feed(page.text)
            typed = {"name": "Stack Check Gutters", "business_kind": "trade", "status": "lead"}
            fields = {name: (None, value) for name, value in {**hidden.fields, **typed}.items()}

            def post(headers: dict[str, str]) -> httpx2.Response:
                return browser.post(
                    "/clients/new", files=fields, headers={"Cookie": cookie, **headers}
                )

            own = post({"Origin": ORIGIN})
            other = post({"Origin": OTHER_SITE})
            forged = post({"Origin": ORIGIN, "X-Forwarded-Host": "server.check.invalid"})
        added = re.fullmatch(
            r"/clients/[0-9a-f-]{36}", httpx2.URL(own.headers.get("location", "")).path
        )
        self.check(
            "a form's server action works through the front door",
            page.status_code == 200
            and bool(hidden.fields)
            and own.status_code == 303
            and bool(added),
            f"page {page.status_code}, post {own.status_code}",
        )
        self.check(
            "a server action from another app's page is refused",
            other.status_code == 403,
            other.status_code,
        )
        self.check(
            "a forged X-Forwarded-Host changes nothing",
            forged.status_code == 303,
            forged.status_code,
        )

    def check_other_site(self) -> None:
        """Check that a page of another app under the same site can't write here."""
        with httpx2.Client(base_url=self.address, timeout=20) as browser:
            answer = browser.post(
                "/auth/sign-in",
                data={"email": EMAIL, "password": self.password},
                headers={"Origin": OTHER_SITE},
            )
        refused = answer.status_code == 403 and not answer.headers.get_list("set-cookie")
        self.check("a write from another app's page is refused", refused, answer.status_code)

    def refused_start(self, user: str, password: str) -> str:
        """Start a second API as another database role. Return its log, or "" if it stayed up."""
        name = f"{self.project}-refused"
        self.stack.compose(
            *("run", "--detach", "--no-deps", "--name", name),
            *("--env", f"DATABASE_USER={user}", "--env", "DATABASE_PASSWORD", "api"),
            capture=True,
            extra={"DATABASE_PASSWORD": password},
        )
        try:
            deadline = time.monotonic() + SETTLE_SECONDS
            while time.monotonic() < deadline:
                state = docker("inspect", name, "--format", "{{.State.Running}} {{.RestartCount}}")
                if state.split() != ["true", "0"]:
                    return docker("logs", name)
                time.sleep(0.5)
            return ""
        finally:
            docker("rm", "--force", name)

    def check_roles(self) -> None:
        """Check that the API won't start as the owner, nor as a superuser."""
        read = self.stack.secrets.read
        refused = "may do more than it should"
        log = self.refused_start("taban_owner", read("migrate/database_owner_password") or "")
        self.check("the API won't start as the owner role", refused in log, log[-300:])

        superuser = read("db/postgres_password") or ""
        log = self.refused_start("supabase_admin", superuser)
        barred = re.search(
            r'no pg_hba\.conf entry for host "[\d.]+", user "supabase_admin"', self.logs("db")
        )
        self.check("PostgreSQL bars a superuser from the network", bool(log and barred))

        hba = self.config / "open_pg_hba.conf"
        hba.write_text(OPEN_HBA, encoding="utf-8")
        hba.chmod(0o644)
        overlay = self.config / "open-hba.yaml"
        volume = {"type": "bind", "source": str(hba), "target": "/etc/taban/pg_hba.conf"}
        # JSON is YAML. Compose merges volumes by their target.
        overlay.write_text(json.dumps({"services": {"db": {"volumes": [volume]}}}))
        opened = server.Stack(
            self.config, self.project, (*self.stack.overlays, overlay), tag=self.stack.tag
        )
        opened.compose("up", "--detach", "--no-build", "--wait", "db", capture=True)
        log = self.refused_start("supabase_admin", superuser)
        self.check("the API won't start as a superuser, even let in", refused in log, log[-300:])
        # Put the real file back: it is the one that lets a backup in.
        self.stack.wait_for("db")

    def check_password_change(self) -> None:
        """Give the user a new password, and check that only it works."""
        old, self.password = self.password, secrets.token_urlsafe(18)
        self.stack.change_password(EMAIL, password=self.password)
        backups = Backups(self.stack)
        said = ""
        try:
            backups.fingerprint(EMAIL, old)
            refused = False
        except subprocess.CalledProcessError as error:
            said = error.stderr
            refused = "the sign-in was refused (400)" in said
        self.check("the old password stops working when it is changed", refused, said)

    def check_bad_backups(self, backups: Backups) -> None:
        """Check that a backup that can't be restored is never kept."""

        def in_database(*command: str) -> subprocess.CompletedProcess[str]:
            return self.stack.compose(
                "exec", "--no-TTY", "db", *command, check=False, capture=True, stdin=""
            )

        script = "/etc/taban/backup.sh"
        good = in_database(script, "stage").returncode == 0
        in_database("sh", "-c", "printf x >> /home/postgres/global/pg_control")
        changed = in_database(script, "verify").returncode != 0
        in_database(script, "stage")
        in_database("sh", "-c", "rm /home/postgres/pg_wal/0*")
        cut_short = in_database(script, "verify").returncode != 0
        in_database(script, "clear")
        self.check("a damaged copy of the database is noticed", good and changed)
        self.check("a copy without its write-ahead log is noticed", good and cut_short)

        self.stack.compose("stop", "db", capture=True)
        try:
            backups.backup(wait=0)
            refused = False
        except StackError:
            refused = True
        kept = len(backups.snapshots())
        self.stack.wait_for("db")
        self.check(
            "with the database down, the backup fails and keeps nothing", refused and not kept
        )

    def check_backups(self, token: str) -> None:
        """Back up, restore into a second stack, then restore this one."""
        backups = Backups(self.stack)
        backups.init()
        self.check_bad_backups(backups)

        try:
            held = backups.restore_test(EMAIL, self.password)
            self.check(f"a second stack restores the same {describe(held)}", bool(held["versions"]))
        except StackError as error:
            self.check("a second stack restores the same data", False, error)
        leftovers = docker("volume", "ls", "--quiet", "--filter", f"name={self.project}-restore")
        self.check("the second stack is gone again", not leftovers.strip(), leftovers)
        staging = self.stack.compose(
            "exec", "--no-TTY", "db", "ls", "-A", "/home/postgres", capture=True, stdin=""
        ).stdout
        self.check("no copy of the database is left in the staging folder", not staging.strip())

        first = backups.find("latest")
        before = backups.fingerprint(EMAIL, self.password)
        self.probe({"token": token, "add_client": True})
        after = backups.fingerprint(EMAIL, self.password)
        backups.restore(first.id, confirm=lambda _: True)
        restored = backups.fingerprint(EMAIL, self.password)
        undone = len(after["clients"]) == len(before["clients"]) + 1 and restored == before
        self.check("restoring this stack goes back to the backup", undone)
        kept = backups.snapshots()
        self.check("what the restore replaced was backed up first", len(kept) == 2, kept)
        backups.check()
        self.check("the last backup counts as recent", backups.state()[0], backups.state()[1])

    def check_stop(self) -> None:
        """Check that stopping is clean, and that the next start says so."""
        self.stack.compose("down", capture=True)
        self.stack.compose("up", "--detach", "--no-build", "--wait", capture=True)
        log = self.logs("db")
        clean = "database system was shut down at" in log
        dirty = "not properly shut down" in log or "was interrupted" in log
        self.check("stopping the stack shut the database down cleanly", clean and not dirty)

    def check_reboot(self) -> None:
        """Start the containers in the worst order, as Docker may after a reboot."""
        # A reboot restarts this check's front door too. Started first, it is
        # healthy only once it has reached the team app again.
        started = ("front-door", *reversed(server.SERVICES))
        containers = [self.container(service) for service in started]
        docker("stop", *containers)
        for container in containers:
            docker("start", container)
        deadline = time.monotonic() + SETTLE_SECONDS
        states: list[str] = []
        while time.monotonic() < deadline:
            format_ = "{{.State.Health.Status}}"
            states = docker("inspect", "--format", format_, *containers).split()
            if states == ["healthy"] * len(containers):
                break
            time.sleep(1)
        self.check(
            "started in the wrong order, everything settles", set(states) == {"healthy"}, states
        )

    def secret_values(self) -> dict[str, str]:
        """Every secret in this run, by name. The keys count by their secret members."""
        values = {"the user's password": self.password}
        values["the tailnet key"] = self.stack.secrets.read(server.TAILNET_KEY) or ""
        values["the backups' password"] = read_env(self.config / "backup.env", "")[
            "RESTIC_PASSWORD"
        ]
        for name in server.SECRET_FILES:
            content = self.stack.secrets.read(name) or ""
            if name in (server.JWT_KEYS, server.ADMIN_KEY):
                keys = json.loads(content)
                for key in keys if isinstance(keys, list) else [keys]:
                    values[f"{name} ({key['kty']})"] = key.get("d") or key["k"]
            else:
                values[name] = content
        return values

    def check_leaks(self, when: str) -> None:
        """Check that no log line and no container setting holds a secret."""
        seen = {f"{service}'s log": self.logs(service) for service in server.SERVICES}
        for service in server.SERVICES:
            seen[f"{service}'s settings"] = docker("inspect", self.container(service))
        leaks = [
            f"{name} in {place}"
            for place, text in seen.items()
            for name, value in self.secret_values().items()
            if value in text
        ]
        self.check(f"no secret is in a log or a container's settings, {when}", not leaks, leaks)


class _HiddenFields(HTMLParser):
    """The hidden fields of the form inside `<main>`: the ones React adds for its action."""

    def __init__(self) -> None:
        super().__init__()
        self.fields: dict[str, str] = {}
        self._in_main = False
        self._in_form = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        """Note where the form starts, and keep each hidden input in it."""
        found = dict(attrs)
        if tag == "main":
            self._in_main = True
        elif tag == "form" and self._in_main:
            self._in_form = True
        elif tag == "input" and self._in_form and found.get("type") == "hidden":
            name = found.get("name")
            if name:
                self.fields[name] = found.get("value") or ""

    def handle_endtag(self, tag: str) -> None:
        """Stop at the end of the form."""
        if tag == "form":
            self._in_form = False


def clean(part: str) -> None:
    """Remove one part's own containers, networks, volumes and files."""
    project, config = f"{PREFIX}-{part}", FOLDER / part
    for name in (f"{project}-restore", project):
        server.Stack(config, name, tag="check").discard()
    if config.exists():
        shutil.rmtree(config)


def stand_ins(config: Path, port: int) -> Path:
    """Stand in for the tailnet. Returns the Compose file that does."""
    compose = (ROOT / "deploy" / "compose.yaml").read_text(encoding="utf-8")
    found = re.search(r"image: (nginxinc/nginx-unprivileged:\S+)", compose)
    if found is None:
        raise StackError("compose.yaml names no nginx image for the front door")
    door = config / "front-door.conf"
    door.write_text(FRONT_DOOR.replace("HOST", ORIGIN.removeprefix("https://")), encoding="utf-8")
    door.chmod(0o644)
    overlay = config / "stand-ins.yaml"
    replaced = {"IMAGE": found[1], "CONF": str(door), "PORT": str(port)}
    overlay.write_text(re.sub("IMAGE|CONF|PORT", lambda m: replaced[m[0]], STAND_INS))
    return overlay


def local_backups(config: Path) -> Path:
    """Send the backups to a folder instead of a bucket. Returns the Compose file that does."""
    repository = config / "repository"
    repository.mkdir()
    settings = config / "backup.env"
    settings.touch(mode=0o600)
    settings.write_text(f"RESTIC_REPOSITORY=/repository\nRESTIC_PASSWORD={secrets.token_hex(32)}\n")
    mount = {"type": "bind", "source": str(repository), "target": "/repository"}
    overlay = config / "local-backups.yaml"
    services = {name: {"volumes": [mount]} for name in ("restic", "restore")}
    overlay.write_text(json.dumps({"services": services}))
    return overlay


def start(checker: Checker) -> tuple[str, dict[str, str]]:
    """Start a new stack, sign in, and save some data. Returns a token and the data's ids."""
    stack = checker.stack
    stack.create_secrets()
    # Never used here: the tailnet machine is told no key. It only has to exist.
    stack.set_tailnet_key(f"tskey-auth-kcheck-{secrets.token_hex(16)}")
    stack.migrate()
    stack.up()
    checker.check("every service is healthy", all(map(stack.healthy, server.SERVICES)))
    # The database's log now holds its whole set-up, passwords and all if logged.
    checker.check_leaks("after the set-up")
    stack.add_user(EMAIL, "admin", password=checker.password)
    token = checker.sign_in("signs in through the team app and the real Supabase Auth")
    site_file = json.loads(SITE_FILE.read_text(encoding="utf-8"))
    admin_key = json.loads(stack.secrets.read(server.ADMIN_KEY) or "")
    ids = checker.probe({"token": token, "admin_key": admin_key, "site_file": site_file})
    return token, ids


def run_running(checker: Checker) -> None:
    """Check the stack itself: who reaches what, who may do what, stopping and starting."""
    stack = checker.stack
    _, ids = start(checker)
    before = {name: stack.secrets.read(name) for name in server.SECRET_FILES}
    checker.check_containers()
    checker.check_tailnet_machine()
    checker.check_other_site()
    checker.check_form_action()
    checker.check_roles()
    checker.check_stop()
    token = checker.sign_in("signs in again after a full stop")
    site_file = json.loads(SITE_FILE.read_text(encoding="utf-8"))
    checker.probe({"token": token, "ids": ids, "site_file": site_file})
    checker.check_reboot()
    checker.sign_in("signs in again after that")
    stack.create_secrets()
    after = {name: stack.secrets.read(name) for name in server.SECRET_FILES}
    checker.check("creating the secrets again changes none of them", before == after)
    checker.check_leaks("at the end")


def run_backups(checker: Checker) -> None:
    """Check the account commands, backups and restores."""
    token, _ = start(checker)
    checker.check_password_change()
    checker.check_backups(token)
    checker.sign_in("signs in after the restore")
    checker.check_leaks("at the end")


PARTS: Final[dict[str, Callable[[Checker], None]]] = {
    "running": run_running,
    "backups": run_backups,
}


def run_part(part: str, *, keep: bool) -> int:
    """Run one part on its own stack, then remove everything it made.

    Args:
        part: Which: a key of `PARTS`.
        keep: Leave the stack running.

    Returns:
        The process exit code.
    """
    clean(part)
    port, config = free_port(), FOLDER / part
    config.mkdir(mode=0o700, parents=True)
    settings = config / "server.env"
    settings.touch(mode=0o600)
    settings.write_text(f"STUDIO_ORIGIN={ORIGIN}\n")
    overlays = (local_backups(config), stand_ins(config, port))
    checker = Checker(server.Stack(config, f"{PREFIX}-{part}", overlays, tag="check"), port)
    started = time.monotonic()
    try:
        PARTS[part](checker)
    except (StackError, subprocess.SubprocessError, httpx2.HTTPError) as error:
        output = getattr(error, "output", None) or getattr(error, "stderr", None) or ""
        checker.check(f"the run finished ({type(error).__name__})", False, str(output)[-1500:])
        with contextlib.suppress(subprocess.CalledProcessError):
            for service in server.SERVICES:
                if checker.container(service):
                    print(f"--- {service}\n{checker.logs(service)[-1500:]}")
    finally:
        if keep:
            print(f"left running at {checker.address}; run it again to clean up")
        else:
            clean(part)
    passed = checker.count - len(checker.failed)
    took = time.monotonic() - started
    print(f"{passed} of {checker.count} checks passed, in {took:.0f} s.")
    return 1 if checker.failed else 0


def run_child(part: str, *, keep: bool) -> int:
    """Run one part as its own process, with its name before each line it prints."""
    command = [sys.executable, "-u", __file__, "--part", part, *(["--keep"] if keep else [])]
    with subprocess.Popen(  # noqa: S603 — this script, no shell
        command,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    ) as child:
        for line in child.stdout or ():
            # Compose's own progress says nothing about the checks.
            if not re.match(r" (Container|Network|Volume|Image) ", line):
                print(f"{part}: {line}", end="", flush=True)
    return child.returncode


def main(argv: list[str] | None = None) -> int:
    """Run the check: both parts side by side, or one of them.

    Args:
        argv: Command-line arguments, without the program name.

    Returns:
        The process exit code.
    """
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument("--part", choices=sorted(PARTS), help="run only this part")
    parser.add_argument(
        "--keep", action="store_true", help="leave the stacks running, to look at them"
    )
    arguments = parser.parse_args(argv)
    if arguments.part:
        return run_part(arguments.part, keep=arguments.keep)
    print("stack-check: building the images, then starting two stacks", flush=True)
    with ThreadPoolExecutor() as both:
        codes = list(both.map(lambda part: run_child(part, keep=arguments.keep), PARTS))
    print(f"stack-check: {'everything passed' if not any(codes) else 'FAILED'}.")
    return max(codes)


if __name__ == "__main__":
    os.umask(0o077)
    raise SystemExit(main())
