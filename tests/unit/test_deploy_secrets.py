"""The home server's secrets: made once, kept, readable by one container, never shown."""

from __future__ import annotations

import base64
import json
import re
import stat
import time
from typing import TYPE_CHECKING

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec

import auth_admin
import new_jwk
import stack
from common import StackError

if TYPE_CHECKING:
    from pathlib import Path


@pytest.fixture
def folder(tmp_path: Path) -> stack.SecretsFolder:
    return stack.SecretsFolder(tmp_path / "secrets", chown=False)


def create(folder: stack.SecretsFolder, *, database_exists: bool = False) -> list[str]:
    return folder.create_missing(new_jwk.new_signing_key, database_exists=database_exists)


def values(folder: stack.SecretsFolder) -> dict[str, str | None]:
    return {name: folder.read(name) for name in stack.SECRET_FILES}


@pytest.mark.integration  # writes files
def test_creates_every_secret_readable_by_its_owner_only(folder: stack.SecretsFolder) -> None:
    created = create(folder)

    paths = [folder.root / name for name in stack.SECRET_FILES]
    assert set(created) == set(stack.SECRET_FILES)
    assert {stat.S_IMODE(path.stat().st_mode) for path in paths} == {0o400}
    folders = {folder.root, *(path.parent for path in paths)}
    assert {stat.S_IMODE(path.stat().st_mode) for path in folders} == {0o700}
    assert sorted(path for path in folder.root.rglob("*") if path.is_file()) == sorted(paths)


@pytest.mark.integration  # writes files
def test_running_it_again_changes_nothing(folder: stack.SecretsFolder) -> None:
    create(folder)
    before = values(folder)

    created = create(folder, database_exists=True)

    assert created == []
    assert values(folder) == before


@pytest.mark.integration  # writes files
def test_every_copy_of_a_password_agrees_and_no_two_passwords_do(
    folder: stack.SecretsFolder,
) -> None:
    create(folder)

    distinct = [{folder.read(name) for name in names} for names in stack.PASSWORDS]
    assert [len(copies) for copies in distinct] == [1] * len(stack.PASSWORDS)
    assert len(set().union(*distinct)) == len(stack.PASSWORDS)
    # start.sh puts one into a URL, and the database's set-up into SQL.
    assert all(re.fullmatch(r"[\w-]{43}", str(value)) for copy in distinct for value in copy)


@pytest.mark.integration  # writes files
@pytest.mark.parametrize("name", stack.SECRET_FILES)
def test_a_missing_copy_is_made_from_the_others(folder: stack.SecretsFolder, name: str) -> None:
    alone = {names[0] for names in stack.PASSWORDS if len(names) == 1} | {stack.JWT_KEYS}
    create(folder)
    before = folder.read(name)
    (folder.root / name).unlink()

    created = create(folder)

    assert created == [name]
    assert (folder.read(name) == before) is (name not in alone)


@pytest.mark.integration  # writes files
def test_refuses_a_new_password_for_a_database_that_exists(folder: stack.SecretsFolder) -> None:
    create(folder)
    for name in stack.PASSWORDS[2]:
        (folder.root / name).unlink()

    with pytest.raises(StackError, match="database that uses it still exists"):
        create(folder, database_exists=True)

    assert folder.missing() == list(stack.PASSWORDS[2])


@pytest.mark.integration  # writes files
def test_refuses_copies_that_disagree(folder: stack.SecretsFolder) -> None:
    create(folder)
    folder.write("api/database_password", "another")

    with pytest.raises(StackError, match="should hold the same secret") as raised:
        create(folder)

    assert "another" not in str(raised.value)


@pytest.mark.integration  # writes files
def test_refuses_an_admin_key_gotrue_does_not_hold(folder: stack.SecretsFolder) -> None:
    create(folder)
    folder.write(stack.ADMIN_KEY, json.dumps(stack.new_admin_key()))

    with pytest.raises(StackError, match="is not the admin key"):
        create(folder)


@pytest.mark.integration  # writes files
def test_gotrue_gets_one_key_to_sign_with_and_one_that_only_checks(
    folder: stack.SecretsFolder,
) -> None:
    create(folder)

    signing, admin = json.loads(folder.read(stack.JWT_KEYS) or "")
    assert (signing["kty"], signing["alg"], signing["key_ops"]) == (
        "EC",
        "ES256",
        ["sign", "verify"],
    )
    assert (admin["kty"], admin["alg"], admin["key_ops"]) == ("oct", "HS256", ["verify"])
    assert signing["kid"] != admin["kid"]
    assert json.loads(folder.read(stack.ADMIN_KEY) or "") == admin


@pytest.mark.integration  # writes files
def test_the_command_prints_names_and_never_a_value(
    tmp_path: Path, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(stack.Stack, "compose", lambda *_, **__: None)
    monkeypatch.setattr(stack.Stack, "database_exists", lambda _: False)
    monkeypatch.setattr(stack.Stack, "new_signing_key", lambda _: new_jwk.new_signing_key())
    server = stack.Stack(tmp_path, tag="test")

    server.create_secrets()

    output = "".join(capsys.readouterr())
    assert "created" in output
    for value in values(server.secrets).values():
        assert value
        assert value not in output
    for key in json.loads(server.secrets.read(stack.JWT_KEYS) or ""):
        assert key.get("d", key.get("k")) not in output


@pytest.mark.unit
def test_the_signing_key_is_a_valid_p256_key() -> None:
    key = jwt.PyJWK(new_jwk.new_signing_key()).key

    assert isinstance(key, ec.EllipticCurvePrivateKey)
    assert key.curve.name == "secp256r1"


@pytest.mark.unit
def test_the_admin_token_names_its_key_and_lasts_a_minute() -> None:
    key = stack.new_admin_key()
    now = int(time.time())

    token = auth_admin.admin_token(key, now=now)

    secret = base64.urlsafe_b64decode(f"{key['k']}=")
    claims = jwt.decode(token, secret, algorithms=["HS256"])
    assert jwt.get_unverified_header(token)["kid"] == key["kid"]
    assert claims == {"role": "service_role", "iat": now, "exp": now + 60}


@pytest.mark.unit
@pytest.mark.parametrize(
    ("password", "complaint"),
    [("short", "at least 12 characters"), ("é" * 37, "at most 72 bytes")],
)
def test_a_password_gotrue_would_refuse_is_refused_first(password: str, complaint: str) -> None:
    with pytest.raises(auth_admin.AccountError, match=complaint) as raised:
        auth_admin.check_password(password)

    assert password not in str(raised.value)


# --- server.env ----------------------------------------------------------------------


@pytest.mark.integration  # reads a file
def test_reads_the_servers_settings(tmp_path: Path) -> None:
    path = tmp_path / "server.env"
    path.write_text("# a comment\n\nSTUDIO_ORIGIN = https://taban.tailnet.ts.net\n")

    assert stack.read_settings(path) == {
        "STUDIO_ORIGIN": "https://taban.tailnet.ts.net",
        "TAILSCALE_HOSTNAME": "taban",
    }


@pytest.mark.integration  # reads a file
def test_the_team_apps_machine_may_have_another_name(tmp_path: Path) -> None:
    path = tmp_path / "server.env"
    path.write_text("STUDIO_ORIGIN=https://studio-2.tailnet.ts.net\nTAILSCALE_HOSTNAME=studio-2\n")

    assert stack.read_settings(path)["TAILSCALE_HOSTNAME"] == "studio-2"


@pytest.mark.integration  # reads a file
@pytest.mark.parametrize(
    ("content", "complaint"),
    [
        (None, "doesn't exist"),
        ("HEALTHCHECK_URL=\n", "set STUDIO_ORIGIN"),
        ("STUDIO_ORIGIN=https://taban.tailnet-name.ts.net\n", "still the example"),
        ("STUDIO_ORIGIN=https://taban.tailnet.ts.net\nSTUDIO_PORT=3100\n", "no longer used"),
        ("STUDIO_ORIGIN=https://taban.tailnet.ts.net\nTAILSCALE_HOSTNAME=Taban\n", "lower-case"),
        ("STUDIO_ORIGIN=https://server.tailnet.ts.net\n", "https://taban.<tailnet>"),
        ("STUDIO_ORIGIN=https://taban.tailnet.ts.net:8443\n", "no port"),
        ("STUDIO_ORIGIN=https://taban.tailnet.ts.net/\n", "no port"),
        ("STUDIO_ORIGIN=http://taban.tailnet.ts.net\n", "https://taban"),
        ("STUDIO_ORIGIN=https://taban\n", "https://taban.<tailnet>"),
    ],
)
def test_refuses_settings_that_are_not_filled_in_or_not_the_tailnet_machine(
    tmp_path: Path, content: str | None, complaint: str
) -> None:
    path = tmp_path / "server.env"
    if content is not None:
        path.write_text(content)

    with pytest.raises(StackError, match=re.escape(complaint)):
        stack.read_settings(path)


@pytest.mark.integration  # reads a file
def test_compose_sees_no_stray_variable(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    (tmp_path / "server.env").write_text("STUDIO_ORIGIN=https://taban.tailnet.ts.net\n")
    monkeypatch.setenv("STUDIO_ORIGIN", "https://elsewhere.example")
    monkeypatch.setenv("COMPOSE_FILE", "/somewhere/else.yaml")

    environment = stack.Stack(tmp_path, tag="test").environment()

    assert environment["STUDIO_ORIGIN"] == "https://taban.tailnet.ts.net"
    assert "COMPOSE_FILE" not in environment
