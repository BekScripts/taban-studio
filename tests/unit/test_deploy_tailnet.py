"""The team app's machine on the tailnet (ADR 0024): its key, its Serve config, no ports."""

from __future__ import annotations

import json
import stat
import subprocess
from typing import TYPE_CHECKING, Any

import pytest

import stack
from common import StackError

if TYPE_CHECKING:
    from pathlib import Path

HOST = "taban.tailnet.ts.net"
KEY = "tskey-auth-kfake-notarealkey"
SERVED: dict[str, Any] = {
    "TCP": {"443": {"HTTPS": True}},
    "Web": {f"{HOST}:443": {"Handlers": {"/": {"Proxy": "http://studio.taban.internal:3000"}}}},
    "AllowFunnel": {f"{HOST}:443": False},
}


def served(**changes: Any) -> dict[str, Any]:
    return {**json.loads(json.dumps(SERVED)), **changes}


class FakeStack(stack.Stack):
    """A stack whose `docker compose` answers from what the test set."""

    def __init__(self, config: Path, **answers: object) -> None:
        super().__init__(config, project="fake", tag="abc123")
        self.answers = answers
        self.calls: list[tuple[str, ...]] = []

    def compose(self, *arguments: str, **options: Any) -> subprocess.CompletedProcess[str]:
        self.calls.append(arguments)
        for words, answer in (
            (("config",), self.answers.get("compose_config")),
            (("serve", "status", "--json"), self.answers.get("serve")),
            (("status", "--json"), self.answers.get("status")),
        ):
            if " ".join(words) in " ".join(arguments):
                if answer is None:
                    raise subprocess.CalledProcessError(1, ["docker"], "", "no such service")
                return subprocess.CompletedProcess(["docker"], 0, json.dumps(answer), "")
        return subprocess.CompletedProcess(["docker"], 0, "", "")


@pytest.fixture
def config(tmp_path: Path) -> Path:
    (tmp_path / "server.env").write_text(f"STUDIO_ORIGIN=https://{HOST}\n")
    return tmp_path


# --- what Serve does -----------------------------------------------------------------


@pytest.mark.unit
def test_a_serve_config_that_passes_everything_to_the_team_app_is_right() -> None:
    assert stack.serve_problems(SERVED, HOST) == []


@pytest.mark.unit
def test_a_serve_config_with_no_funnel_setting_is_right() -> None:
    config = served()
    del config["AllowFunnel"]

    assert stack.serve_problems(config, HOST) == []


@pytest.mark.unit
@pytest.mark.parametrize(
    ("change", "complaint"),
    [
        ({"AllowFunnel": {f"{HOST}:443": True}}, "Funnel is on"),
        ({"TCP": {"443": {"HTTPS": True}, "8443": {"HTTPS": True}}}, "443 for HTTPS only"),
        ({"TCP": {"443": {"TCPForward": "127.0.0.1:3000"}}}, "443 for HTTPS only"),
        (
            {"Web": {f"{HOST}:443": {"Handlers": {"/": {"Proxy": "http://127.0.0.1:8080"}}}}},
            "pass / to http://studio.taban.internal:3000 only",
        ),
        (
            {
                "Web": {
                    f"{HOST}:443": {
                        "Handlers": {
                            "/": {"Proxy": "http://studio.taban.internal:3000"},
                            "/files": {"Path": "/var/lib/tailscale"},
                        }
                    }
                }
            },
            "pass / to",
        ),
        (
            {"Web": {"other.tailnet.ts.net:443": SERVED["Web"][f"{HOST}:443"]}},
            f"for {HOST}:443",
        ),
        ({"Services": {"svc:other": {}}}, "does more than serve the team app: Services"),
    ],
)
def test_a_serve_config_that_does_anything_else_is_wrong(
    change: dict[str, Any], complaint: str
) -> None:
    problems = stack.serve_problems(served(**change), HOST)

    assert [problem for problem in problems if complaint in problem] != []


# --- no ports ------------------------------------------------------------------------


@pytest.mark.unit
def test_names_each_service_that_publishes_a_port() -> None:
    config = {
        "services": {
            "studio": {"ports": [{"published": "3100", "target": 3000}]},
            "api": {"ports": []},
            "db": {},
        }
    }

    assert stack.published_ports(config) == ["studio"]


@pytest.mark.integration  # reads server.env
def test_the_server_commands_refuse_a_stack_that_publishes_a_port(config: Path) -> None:
    published = {"services": {"front-door": {"ports": [{"published": "8080"}]}, "db": {}}}
    server = FakeStack(config, compose_config=published)

    with pytest.raises(StackError, match="front-door would publish a port"):
        stack._run(server, stack._parser().parse_args(["up"]))

    assert [call for call in server.calls if "build" in call] == []


@pytest.mark.unit
@pytest.mark.parametrize("command", ["up", "update main", "apply", "restore"])
def test_every_command_that_starts_the_whole_stack_checks_for_ports_first(command: str) -> None:
    assert stack._parser().parse_args(command.split()).command in stack.STARTS_EVERYTHING


@pytest.mark.integration  # reads server.env
def test_the_port_check_looks_at_every_profile(config: Path) -> None:
    server = FakeStack(config, compose_config={"services": {}})

    server.require_nothing_published()

    assert server.calls == [("--profile", "*", "config", "--format", "json")]


# --- the auth key --------------------------------------------------------------------


@pytest.mark.integration  # writes a file
def test_a_tailnet_key_is_saved_for_its_container_only(config: Path) -> None:
    server = FakeStack(config)

    server.set_tailnet_key(f"  {KEY}\n")

    path = config / "secrets" / stack.TAILNET_KEY
    assert path.read_text() == KEY
    assert stat.S_IMODE(path.stat().st_mode) == 0o400
    assert stat.S_IMODE(path.parent.stat().st_mode) == 0o700


@pytest.mark.integration  # writes a file
def test_a_new_tailnet_key_replaces_the_old_one(config: Path) -> None:
    server = FakeStack(config)
    server.set_tailnet_key(KEY)

    server.set_tailnet_key(KEY.replace("kfake", "kother"))

    assert server.secrets.read(stack.TAILNET_KEY) == KEY.replace("kfake", "kother")


@pytest.mark.integration  # writes nothing, but would
@pytest.mark.parametrize(
    "typed",
    ["", "tskey-client-kfake-notarealkey", "tskey-api-kfake-notarealkey", "kfake-notarealkey"],
)
def test_something_that_is_not_an_auth_key_is_refused_and_never_repeated(
    config: Path, typed: str
) -> None:
    server = FakeStack(config)

    with pytest.raises(StackError, match="not a Tailscale auth key") as raised:
        server.set_tailnet_key(typed)

    assert server.secrets.read(stack.TAILNET_KEY) is None
    assert not typed or typed not in str(raised.value)


@pytest.mark.integration  # reads a file
def test_the_stack_wont_start_without_a_tailnet_key(config: Path) -> None:
    server = FakeStack(config)

    with pytest.raises(StackError, match="server-tailnet-key"):
        server.require_tailnet_key()


@pytest.mark.unit
def test_the_tailnet_key_is_not_one_of_the_secrets_this_file_makes() -> None:
    assert stack.TAILNET_KEY not in stack.SECRET_FILES
    assert stack.CONSUMERS["tailscale"] == 10005


# --- where its state is kept ---------------------------------------------------------


@pytest.mark.unit
def test_the_servers_tailnet_state_is_under_var_lib() -> None:
    assert stack.Stack(stack.DEFAULT_CONFIG, tag="x").state == stack.DEFAULT_STATE


@pytest.mark.unit
def test_another_stack_keeps_its_tailnet_state_with_its_settings(tmp_path: Path) -> None:
    assert stack.Stack(tmp_path, project="other", tag="x").state == tmp_path / "state"


@pytest.mark.integration  # makes folders
def test_the_state_folder_is_made_for_its_owner_only(config: Path) -> None:
    server = FakeStack(config)

    server.prepare_state()

    folders = (config / "state", config / "state" / "tailscale")
    assert [stat.S_IMODE(folder.stat().st_mode) for folder in folders] == [0o700, 0o700]
    assert server.environment()["TABAN_STATE"] == str(config / "state")


# --- what status says ----------------------------------------------------------------


def node(state: str = "Running", name: str = f"{HOST}.") -> dict[str, Any]:
    return {"BackendState": state, "Self": {"DNSName": name}}


@pytest.mark.integration  # reads server.env
def test_status_says_the_machine_serves_the_team_app_under_its_own_name(config: Path) -> None:
    server = FakeStack(config, status=node(), serve=SERVED)

    assert server.tailnet() == (True, f"{HOST}, serving the team app on 443, Funnel off")


@pytest.mark.integration  # reads server.env
@pytest.mark.parametrize(
    ("answers", "complaint"),
    [
        ({"status": node("NeedsLogin"), "serve": SERVED}, "not signed in (NeedsLogin)"),
        ({"status": node(name="taban-1.tailnet.ts.net."), "serve": SERVED}, "taban-1.tailnet"),
        ({"status": node(), "serve": served(AllowFunnel={f"{HOST}:443": True})}, "Funnel is on"),
        ({"status": node(), "serve": {}}, "Tailscale Serve is wrong"),
        ({"serve": SERVED}, "not answering"),
    ],
)
def test_status_fails_unless_the_machine_and_what_it_serves_are_right(
    config: Path, answers: dict[str, Any], complaint: str
) -> None:
    server = FakeStack(config, **answers)

    ok, line = server.tailnet()

    assert not ok
    assert complaint in line
