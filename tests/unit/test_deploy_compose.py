"""The home server's Compose file keeps the rules in ADR 0023.

`make stack-check` proves the running stack; this reads the files, so a rule
can't be broken without `make check` saying so.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any, Final

import pytest
import yaml

import stack

DEPLOY: Final = Path(stack.__file__).resolve().parent
ROOT: Final = DEPLOY.parent
COMPOSE: Final[dict[str, Any]] = yaml.safe_load((DEPLOY / "compose.yaml").read_text())
SERVICES: Final[dict[str, dict[str, Any]]] = COMPOSE["services"]
ONE_OFFS: Final = ("migrate", "admin")
DIGEST: Final = re.compile(r"^[a-z0-9./-]+:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64}$")
UNSAFE: Final = (
    "privileged",
    "network_mode",
    "pid",
    "ipc",
    "devices",
    "cap_add",
    "userns_mode",
    "extra_hosts",
)

every_service = pytest.mark.parametrize("name", sorted(SERVICES))
long_running = pytest.mark.parametrize("name", stack.SERVICES)


def networks(name: str) -> set[str]:
    return set(SERVICES[name]["networks"])


@pytest.mark.unit
def test_the_services_are_the_planned_ones_and_no_other() -> None:
    assert set(SERVICES) == {*stack.SERVICES, *ONE_OFFS}


@pytest.mark.unit
@every_service
def test_a_service_has_limits(name: str) -> None:
    assert {"mem_limit", "cpus", "pids_limit"} <= SERVICES[name].keys()


@pytest.mark.unit
@every_service
def test_a_service_runs_with_the_least_it_can(name: str) -> None:
    service = SERVICES[name]

    assert service["cap_drop"] == ["ALL"]
    assert service["read_only"] is True
    assert service["security_opt"] == ["no-new-privileges:true"]
    assert re.fullmatch(r"[1-9]\d*:[1-9]\d*", service["user"])
    assert [option for option in UNSAFE if option in service] == []
    assert "docker.sock" not in str(service)


@pytest.mark.unit
@every_service
def test_a_services_logs_are_rotated(name: str) -> None:
    logging = SERVICES[name]["logging"]

    assert logging["driver"] == "json-file"
    assert {"max-size", "max-file"} <= logging["options"].keys()


@pytest.mark.unit
@long_running
def test_a_long_running_service_restarts_reports_its_health_and_may_stop_slowly(name: str) -> None:
    service = SERVICES[name]

    assert service["restart"] == "unless-stopped"
    assert service["healthcheck"]["test"][0] in {"CMD", "CMD-SHELL"}
    assert int(service["stop_grace_period"].removesuffix("s")) >= 20


@pytest.mark.unit
@pytest.mark.parametrize("name", ONE_OFFS)
def test_a_one_off_never_starts_by_itself(name: str) -> None:
    assert SERVICES[name]["restart"] == "no"
    assert SERVICES[name]["profiles"] == ["tools"]


@pytest.mark.unit
def test_the_database_stops_fast_and_cleanly() -> None:
    assert SERVICES["db"]["stop_signal"] == "SIGINT"
    assert SERVICES["db"]["stop_grace_period"] == "60s"


@pytest.mark.unit
def test_the_database_keeps_the_log_a_backup_needs_and_logs_no_password() -> None:
    options = SERVICES["db"]["command"]

    assert "wal_keep_size=1GB" in options
    assert "log_statement=none" in options


@pytest.mark.unit
def test_only_the_team_app_publishes_a_port_and_only_on_loopback() -> None:
    published = {name: service["ports"] for name, service in SERVICES.items() if "ports" in service}

    assert published == {"studio": ["127.0.0.1:${STUDIO_PORT:-3100}:3000"]}


@pytest.mark.unit
def test_every_network_is_internal_but_the_one_the_port_needs() -> None:
    open_networks = {
        name
        for name, network in COMPOSE["networks"].items()
        if not (network or {}).get("internal", False)
    }

    assert open_networks == {"edge"}
    assert {name for name in SERVICES if "edge" in networks(name)} == {"studio"}


@pytest.mark.unit
def test_each_service_reaches_only_what_it_talks_to() -> None:
    assert {name: networks(name) for name in SERVICES} == {
        "db": {"db-auth", "db-api"},
        "auth": {"db-auth", "auth-admin"},
        "auth-gateway": {"auth-admin", "app"},
        "api": {"db-api", "app"},
        "studio": {"app", "edge"},
        "migrate": {"db-api"},
        "admin": {"db-api", "auth-admin"},
    }


@pytest.mark.unit
@every_service
def test_an_image_is_pinned_by_digest_or_built_here(name: str) -> None:
    image = SERVICES[name]["image"]

    if image.startswith("taban-studio-"):
        assert SERVICES[name]["pull_policy"] == "never"
    else:
        assert DIGEST.fullmatch(image)


@pytest.mark.unit
@pytest.mark.parametrize("name", ["api.Dockerfile", "studio.Dockerfile"])
def test_a_dockerfile_pins_its_bases_and_ends_without_root(name: str) -> None:
    lines = (DEPLOY / name).read_text().splitlines()
    bases = [line.split()[1] for line in lines if line.startswith("FROM ")]
    users = [line.split()[1] for line in lines if line.startswith("USER ")]
    service = SERVICES[name.removesuffix(".Dockerfile")]

    assert bases
    assert [base for base in bases if not DIGEST.fullmatch(base)] == []
    assert users[-1] == service["user"]


@pytest.mark.unit
def test_each_container_gets_only_its_own_secrets_and_stack_py_makes_them_all() -> None:
    prefix = "${TABAN_SECRETS:-/etc/taban-studio/secrets}/"
    files = {
        name: secret["file"].removeprefix(prefix) for name, secret in COMPOSE["secrets"].items()
    }
    used = {
        files[secret["source"]]: (name, secret["target"])
        for name, service in SERVICES.items()
        for secret in service.get("secrets", [])
    }

    assert set(files.values()) == set(stack.SECRET_FILES) == set(used)
    assert {path: tuple(path.split("/")) for path in used} == used


@pytest.mark.unit
def test_stack_py_gives_each_secret_to_the_uid_its_container_runs_as() -> None:
    readers = {name: service["user"] for name, service in SERVICES.items() if "secrets" in service}

    assert {name: int(user.split(":")[0]) for name, user in readers.items()} == dict(
        stack.CONSUMERS
    )


@pytest.mark.unit
def test_no_setting_that_looks_secret_is_in_the_environment() -> None:
    allowed = {"POSTGRES_PASSWORD_FILE", "GOTRUE_PASSWORD_MIN_LENGTH", "SUPABASE_PUBLISHABLE_KEY"}
    found = {
        key
        for service in SERVICES.values()
        for key in service.get("environment", {})
        if re.search(r"PASSWORD|SECRET|KEY|TOKEN", key)
    }

    assert found == allowed


@pytest.mark.unit
def test_gotrue_is_never_told_which_algorithms_to_accept() -> None:
    settings = SERVICES["auth"]["environment"].keys()

    assert "GOTRUE_JWT_VALID_METHODS" not in settings
    assert "export GOTRUE_JWT_VALID_METHODS" not in (DEPLOY / "auth" / "start.sh").read_text()


@pytest.mark.unit
def test_every_file_a_container_reads_from_here_is_mounted_read_only_and_hashed() -> None:
    mounts = [
        volume
        for service in SERVICES.values()
        for volume in service.get("volumes", [])
        if volume.startswith(("./", "../", "/"))
    ]

    assert [mount for mount in mounts if not mount.endswith(":ro")] == []
    assert {mount.split(":")[0].removeprefix("./") for mount in mounts} == set(stack.MOUNTED)


@pytest.mark.unit
def test_nothing_made_for_tests_is_deployed() -> None:
    texts = [path.read_text() for path in DEPLOY.rglob("*") if path.suffix in {".yaml", ".sh"}]
    texts += [path.read_text() for path in DEPLOY.glob("*.Dockerfile")]

    for text in texts:
        assert not re.search(r"fake_supabase|serve_test_api|studio-local|next dev", text)


@pytest.mark.unit
def test_an_image_build_sees_only_what_is_listed_and_never_a_secret() -> None:
    lines = (ROOT / ".dockerignore").read_text().splitlines()
    rules = [line for line in lines if line and not line.startswith("#")]
    last_allowed = max(index for index, rule in enumerate(rules) if rule.startswith("!"))

    assert rules[0] == "*"
    for rule in ("**/.env*", "**/.local", "**/.briefs", "**/.git"):
        assert rules.index(rule) > last_allowed
