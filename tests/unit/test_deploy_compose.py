"""The home server's Compose file keeps the rules in ADR 0023.

`make stack-check` proves the running stack; this reads the files, so a rule
can't be broken without `make check` saying so.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Final

import pytest
import yaml

import backups
import releases
import stack

DEPLOY: Final = Path(stack.__file__).resolve().parent
ROOT: Final = DEPLOY.parent
COMPOSE: Final[dict[str, Any]] = yaml.safe_load((DEPLOY / "compose.yaml").read_text())
SERVICES: Final[dict[str, dict[str, Any]]] = COMPOSE["services"]
ONE_OFFS: Final = ("migrate", "admin", "fingerprint", "restic", "restore")
RESTIC: Final = ("restic", "restore")
"""The one-offs that run as root, to read or write every container's files."""

DIGEST: Final = re.compile(r"^[a-z0-9./-]+:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64}$")
UNSAFE: Final = (
    "privileged",
    "network_mode",
    "pid",
    "ipc",
    "devices",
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
    assert [option for option in UNSAFE if option in service] == []
    assert "docker.sock" not in str(service)


@pytest.mark.unit
@pytest.mark.parametrize("name", sorted(set(SERVICES) - set(RESTIC)))
def test_a_service_is_not_root_and_has_no_capability(name: str) -> None:
    assert re.fullmatch(r"[1-9]\d*:[1-9]\d*", SERVICES[name]["user"])
    assert "cap_add" not in SERVICES[name]


@pytest.mark.unit
def test_a_backup_can_read_everything_and_change_nothing() -> None:
    service = SERVICES["restic"]

    assert service["cap_add"] == ["DAC_READ_SEARCH"]
    assert [volume for volume in service["volumes"] if not volume.endswith(":ro")] == []


@pytest.mark.unit
def test_a_restore_writes_exactly_the_volumes_a_backup_holds() -> None:
    def volumes(name: str) -> dict[str, str]:
        mounts = [volume.split(":") for volume in SERVICES[name]["volumes"]]
        return {mount[1]: mount[0] for mount in mounts if mount[1].startswith("/snapshot/")}

    saved, restored = volumes("restic"), volumes("restore")

    assert SERVICES["restore"]["cap_add"] == ["CHOWN", "DAC_OVERRIDE", "FOWNER"]
    assert saved.keys() == restored.keys()
    assert set(restored.values()) == set(backups.REPLACED)
    # The copy a backup reads is the staged one, never the running database's files.
    assert saved["/snapshot/db"] == "backup-staging"
    assert restored["/snapshot/db"] == "db-data"
    assert set(COMPOSE["volumes"]) == {*backups.REPLACED, "backup-staging"}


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
def test_nothing_publishes_a_port_on_the_server() -> None:
    assert [name for name, service in SERVICES.items() if "ports" in service] == []
    assert stack.published_ports(COMPOSE) == []


@pytest.mark.unit
def test_every_network_is_internal_but_the_ways_out_to_the_tailnet_and_the_backups() -> None:
    open_networks = {
        name
        for name, network in COMPOSE["networks"].items()
        if not (network or {}).get("internal", False)
    }

    assert open_networks == {"edge", "backup"}
    assert {name for name in SERVICES if "backup" in networks(name)} == set(RESTIC)
    assert {name for name in SERVICES if "edge" in networks(name)} == {"tailscale"}


@pytest.mark.unit
def test_only_the_tailnet_machine_reaches_the_team_app_from_outside_the_stack() -> None:
    assert {name for name in SERVICES if "front" in networks(name)} == {"tailscale", "studio"}
    assert SERVICES["studio"]["networks"]["front"] == {"aliases": ["studio.taban.internal"]}


@pytest.mark.unit
def test_each_service_reaches_only_what_it_talks_to() -> None:
    assert {name: networks(name) for name in SERVICES} == {
        "db": {"db-auth", "db-api"},
        "auth": {"db-auth", "auth-admin"},
        "auth-gateway": {"auth-admin", "app"},
        "api": {"db-api", "app"},
        "studio": {"app", "front"},
        "tailscale": {"front", "edge"},
        "migrate": {"db-api"},
        "admin": {"db-api", "auth-admin"},
        "fingerprint": {"app"},
        "restic": {"backup"},
        "restore": {"backup"},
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
        name: secret["file"].removeprefix(prefix)
        for name, secret in COMPOSE["secrets"].items()
        if name != "backup_env"
    }
    used = {
        files[secret["source"]]: (name, secret["target"])
        for name, service in SERVICES.items()
        for secret in service.get("secrets", [])
        if name not in RESTIC
    }

    assert set(files.values()) == {*stack.SECRET_FILES, stack.TAILNET_KEY} == set(used)
    assert {path: tuple(path.split("/")) for path in used} == used


@pytest.mark.unit
def test_only_the_backup_containers_get_the_keys_to_the_backups() -> None:
    holders = {
        name
        for name, service in SERVICES.items()
        if "backup_env" in [secret["source"] for secret in service.get("secrets", [])]
    }

    assert holders == set(RESTIC)
    assert [len(SERVICES[name]["secrets"]) for name in RESTIC] == [1, 1]


@pytest.mark.unit
def test_stack_py_gives_each_secret_to_the_uid_its_container_runs_as() -> None:
    readers = {
        name: service["user"]
        for name, service in SERVICES.items()
        if "secrets" in service and name not in RESTIC
    }

    assert {name: int(user.split(":")[0]) for name, user in readers.items()} == dict(
        stack.CONSUMERS
    )


@pytest.mark.unit
def test_no_setting_that_looks_secret_is_in_the_environment() -> None:
    allowed = {
        "POSTGRES_PASSWORD_FILE",
        "GOTRUE_PASSWORD_MIN_LENGTH",
        "SUPABASE_PUBLISHABLE_KEY",
        "TS_AUTHKEY",  # a path to the secret, which the next test holds it to
    }
    found = {
        key
        for service in SERVICES.values()
        for key in service.get("environment", {})
        if re.search(r"PASSWORD|SECRET|KEY|TOKEN", key)
    }

    assert found == allowed


@pytest.mark.unit
def test_the_tailnet_machine_reads_its_auth_key_from_its_own_secret_file() -> None:
    service = SERVICES["tailscale"]

    assert service["secrets"] == [{"source": "tailscale_tailnet_key", "target": "tailnet_key"}]
    assert service["environment"]["TS_AUTHKEY"] == "file:/run/secrets/tailnet_key"
    assert service["environment"]["TS_AUTH_ONCE"] == "true"


@pytest.mark.unit
def test_the_tailnet_machine_needs_no_device_and_gives_no_way_into_the_tailnet() -> None:
    environment = SERVICES["tailscale"]["environment"]
    # Each of these would route, proxy or forward for something else.
    widening = {
        "TS_EXTRA_ARGS",
        "TS_TAILSCALED_EXTRA_ARGS",
        "TS_ROUTES",
        "TS_DEST_IP",
        "TS_SOCKS5_SERVER",
        "TS_OUTBOUND_HTTP_PROXY_LISTEN",
        "TS_TAILNET_TARGET_IP",
        "TS_TAILNET_TARGET_FQDN",
    }

    assert environment["TS_USERSPACE"] == "true"
    assert environment["TS_ACCEPT_DNS"] == "false"
    assert widening & environment.keys() == set()
    assert "devices" not in SERVICES["tailscale"]


@pytest.mark.unit
def test_the_tailnet_machine_keeps_its_state_in_its_own_folder_and_serves_the_file_here() -> None:
    service = SERVICES["tailscale"]

    assert service["environment"]["TS_STATE_DIR"] == "/var/lib/tailscale"
    state = "${TABAN_STATE:-/var/lib/taban-studio}/tailscale:/var/lib/tailscale"

    assert state in service["volumes"]
    assert service["environment"]["TS_SERVE_CONFIG"] == "/etc/taban/serve.json"
    assert "./tailscale/serve.json:/etc/taban/serve.json:ro" in service["volumes"]
    assert service["environment"]["TS_HOSTNAME"] == "${TAILSCALE_HOSTNAME:-taban}"


@pytest.mark.unit
def test_the_serve_config_here_passes_everything_to_the_team_app_on_443_with_funnel_off() -> None:
    config = json.loads((DEPLOY / "tailscale" / "serve.json").read_text())

    assert stack.serve_problems(config, "${TS_CERT_DOMAIN}") == []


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
def test_each_timer_runs_a_command_of_the_installed_checkout() -> None:
    units = {path.name: path.read_text() for path in (DEPLOY / "systemd").iterdir()}
    program = f"ExecStart=/usr/bin/python3 {releases.INSTALLED_AT}/deploy/stack.py "
    commands = {
        name: line.removeprefix(program)
        for name, text in units.items()
        for line in text.splitlines()
        if line.startswith("ExecStart=")
    }

    assert commands == {
        "taban-studio-backup.service": "backup",
        "taban-studio-backup-check.service": "backup-check",
    }
    for command in commands.values():
        assert stack._parser().parse_args([command]).command == command
    assert {name.replace(".service", ".timer") for name in commands} | set(commands) == set(units)


@pytest.mark.unit
def test_nothing_made_for_tests_is_deployed() -> None:
    deployed = {".yaml", ".sh", ".json"}
    texts = [path.read_text() for path in DEPLOY.rglob("*") if path.suffix in deployed]
    texts += [path.read_text() for path in DEPLOY.glob("*.Dockerfile")]

    for text in texts:
        assert not re.search(r"fake_supabase|serve_test_api|studio-local|next dev|front-door", text)


@pytest.mark.unit
def test_an_image_build_sees_only_what_is_listed_and_never_a_secret() -> None:
    lines = (ROOT / ".dockerignore").read_text().splitlines()
    rules = [line for line in lines if line and not line.startswith("#")]
    last_allowed = max(index for index, rule in enumerate(rules) if rule.startswith("!"))

    assert rules[0] == "*"
    for rule in ("**/.env*", "**/.local", "**/.briefs", "**/.git"):
        assert rules.index(rule) > last_allowed
