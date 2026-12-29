"""Prove the home server's stack works, on this computer (`make stack-check`).

Runs the real `deploy/stack.py`, with the real images and settings, as another
Compose project (`taban-studio-check`) with throwaway secrets in
`.local/stack/`, fictional data, and a free port on 127.0.0.1. Then it checks
that:

- every service becomes healthy, and only the team app publishes a port;
- someone can sign in through the team app and the real Supabase Auth;
- tokens, the key set and the auth gateway behave as ADR 0023 says;
- a client, a site and a site file survive a round trip through the API;
- the API won't start as the owner role or as a superuser;
- stopping the stack shuts the database down cleanly, and everything comes
  back, also when the containers start in the wrong order, as after a reboot;
- no secret is in any log or in what `docker inspect` shows.

It isn't part of `make check`: it needs Docker, and takes a few minutes. It
removes its containers, networks, volumes and secrets when it ends, and what a
killed run left behind when it starts; it keeps the images, tagged `check`, so
the next run is quick. It never touches another Compose project.

Usage:
    uv run scripts/check_stack.py [--keep]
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
from dataclasses import dataclass, field
from pathlib import Path
from typing import Final

import httpx2

ROOT: Final = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "deploy"))

import stack as server  # noqa: E402 — deploy/ is not a package

PROJECT: Final = "taban-studio-check"
CONFIG: Final = ROOT / ".local" / "stack"
EMAIL: Final = "stack-check@taban.example"
SITE_FILE: Final = ROOT / "contracts" / "examples" / "valid" / "full.json"
SESSION_COOKIE: Final = "__Host-taban-session"
INTERNAL_NETWORKS: Final = ("db-auth", "db-api", "auth-admin", "app")
SETTLE_SECONDS: Final = 120

OPEN_HBA: Final = """\
local all all trust
host  all all samenet scram-sha-256
"""
"""A pg_hba.conf that lets a superuser in, to prove the API refuses it itself."""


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
        port: The team app's port on 127.0.0.1.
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
    def origin(self) -> str:
        """The team app's address."""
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
        with httpx2.Client(base_url=self.origin, timeout=20) as browser:
            answer = browser.post(
                "/auth/sign-in",
                data={"email": EMAIL, "password": self.password},
                headers={"Origin": self.origin},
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
            *("run", "--rm", "--interactive", "--network", f"{PROJECT}_app"),
            *(self.stack.api_image, "python", "-c", program),
            stdin=json.dumps(asked),
            check=False,
        )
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

    def check_containers(self) -> None:
        """Check ports, networks, privileges and limits as Docker runs them, not as written."""
        published = {}
        loose = []
        for service in server.SERVICES:
            found = json.loads(docker("inspect", self.container(service)))[0]
            host = found["HostConfig"]
            bindings = {
                (binding["HostIp"], binding["HostPort"])
                for ports in (found["NetworkSettings"]["Ports"] or {}).values()
                for binding in ports or []
            }
            if bindings:
                published[service] = bindings
            sockets = [m for m in found["Mounts"] if "docker.sock" in m["Source"]]
            root = found["Config"]["User"].split(":")[0] in ("", "0", "root")
            capabilities = host["CapDrop"] != ["ALL"] or host["CapAdd"]
            unlimited = not (host["Memory"] and host["NanoCpus"] and host["PidsLimit"])
            writable = not host["ReadonlyRootfs"]
            if host["Privileged"] or sockets or root or capabilities or unlimited or writable:
                loose.append(service)
        expected = {"studio": {("127.0.0.1", str(self.port))}}
        self.check("only the team app publishes a port, on 127.0.0.1", published == expected)
        self.check("no container is root, privileged, writable or unlimited", not loose, loose)
        internal = [
            docker("network", "inspect", f"{PROJECT}_{name}", "--format", "{{.Internal}}").strip()
            for name in INTERNAL_NETWORKS
        ]
        self.check("every network but edge is internal", internal == ["true"] * 4, internal)

    def refused_start(self, user: str, password: str) -> str:
        """Start a second API as another database role. Return its log, or "" if it stayed up."""
        name = f"{PROJECT}-refused"
        self.stack.compose(
            *("run", "--detach", "--no-deps", "--name", name),
            *("--env", f"DATABASE_USER={user}", "--env", "DATABASE_PASSWORD", "api"),
            capture=True,
            extra={"DATABASE_PASSWORD": password},
        )
        try:
            deadline = time.monotonic() + 30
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

        hba = CONFIG / "open_pg_hba.conf"
        hba.write_text(OPEN_HBA, encoding="utf-8")
        hba.chmod(0o644)
        overlay = CONFIG / "open-hba.yaml"
        volume = {"type": "bind", "source": str(hba), "target": "/etc/taban/pg_hba.conf"}
        # JSON is YAML. Compose merges volumes by their target.
        overlay.write_text(json.dumps({"services": {"db": {"volumes": [volume]}}}))
        opened = server.Stack(CONFIG, PROJECT, (overlay,), tag=self.stack.tag)
        opened.compose("up", "--detach", "--no-build", "--wait", "db", capture=True)
        log = self.refused_start("supabase_admin", superuser)
        self.check("the API won't start as a superuser, even let in", refused in log, log[-300:])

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
        containers = [self.container(service) for service in reversed(server.SERVICES)]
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


def clean() -> None:
    """Remove this check's own containers, networks, volumes and files."""
    label = f"label=com.docker.compose.project={PROJECT}"
    for kind, listing in (("container", ["ls", "--all"]), ("volume", ["ls"]), ("network", ["ls"])):
        found = docker(kind, *listing, "--quiet", "--filter", label).split()
        if found:
            docker(kind, "rm", *(["--force"] if kind == "container" else []), *found)
    if CONFIG.exists():
        shutil.rmtree(CONFIG)


def run(checker: Checker) -> None:
    """Start the stack and run every check."""
    stack = checker.stack
    print("stack-check: building the images and creating the secrets", flush=True)
    stack.create_secrets()
    before = {name: stack.secrets.read(name) for name in server.SECRET_FILES}
    print("stack-check: a new database, its migrations, then everything", flush=True)
    stack.migrate()
    stack.up()
    checker.check("every service is healthy", stack.status())
    # The database's log now holds its whole set-up, passwords and all if logged.
    checker.check_leaks("after the set-up")

    stack.add_user(EMAIL, "admin", password=checker.password)
    token = checker.sign_in("signs in through the team app and the real Supabase Auth")
    site_file = json.loads(SITE_FILE.read_text(encoding="utf-8"))
    admin_key = json.loads(before[server.ADMIN_KEY] or "")
    ids = checker.probe({"token": token, "admin_key": admin_key, "site_file": site_file})
    checker.check_containers()
    checker.check_roles()

    checker.check_stop()
    token = checker.sign_in("signs in again after a full stop")
    checker.probe({"token": token, "ids": ids, "site_file": site_file})
    checker.check_reboot()
    checker.sign_in("signs in again after that")

    stack.create_secrets()
    after = {name: stack.secrets.read(name) for name in server.SECRET_FILES}
    checker.check("creating the secrets again changes none of them", before == after)
    checker.check_leaks("at the end")


def main(argv: list[str] | None = None) -> int:
    """Run the check, then remove everything it made.

    Args:
        argv: Command-line arguments, without the program name.

    Returns:
        The process exit code.
    """
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument(
        "--keep", action="store_true", help="leave the stack running, to look at it"
    )
    arguments = parser.parse_args(argv)
    clean()
    port = free_port()
    CONFIG.mkdir(mode=0o700, parents=True)
    settings = CONFIG / "server.env"
    settings.touch(mode=0o600)
    settings.write_text(f"STUDIO_ORIGIN=http://127.0.0.1:{port}\nSTUDIO_PORT={port}\n")
    checker = Checker(server.Stack(CONFIG, PROJECT, tag="check"), port)
    started = time.monotonic()
    try:
        run(checker)
    except (server.StackError, subprocess.CalledProcessError, httpx2.HTTPError) as error:
        output = getattr(error, "output", None) or getattr(error, "stderr", None) or ""
        checker.check(f"the run finished ({type(error).__name__})", False, str(output)[-1500:])
        with contextlib.suppress(subprocess.CalledProcessError):
            for service in server.SERVICES:
                if checker.container(service):
                    print(f"--- {service}\n{checker.logs(service)[-1500:]}")
    finally:
        if arguments.keep:
            print(f"stack-check: left running at {checker.origin}; run it again to clean up")
        else:
            clean()
    passed = checker.count - len(checker.failed)
    took = time.monotonic() - started
    print(f"stack-check: {passed} of {checker.count} checks passed, in {took:.0f} s.")
    return 1 if checker.failed else 0


if __name__ == "__main__":
    os.umask(0o077)
    raise SystemExit(main())
