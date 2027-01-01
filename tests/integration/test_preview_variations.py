"""Tests for `scripts/preview_variations.py`, with the site build and the browser faked.

`FAKE_CHROME` answers DevTools commands on the same pipes as the real one, so the
pipe, the throwaway profile and stopping the browser are tested without Chrome.
"""

import base64
import http.client
import json
import subprocess
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import preview_variations as script
import pytest

from taban_domain import Intake, design_variations, intake_facts

pytestmark = pytest.mark.integration

type CapSys = pytest.CaptureFixture[str]

FAKE_CHROME = """#!{python}
import json, os, pathlib, sys
profile = next(each for each in sys.argv if each.startswith("--user-data-dir=")).split("=", 1)[1]
pathlib.Path({seen!r}).write_text(json.dumps([profile, os.getpid(), sys.argv[1:]]))
pathlib.Path(profile, "Preferences").write_text("held")
buffer = b""
while True:
    read = os.read(3, 65536)
    if not read:
        break
    buffer += read
    while b"\\0" in buffer:
        text, buffer = buffer.split(b"\\0", 1)
        message = json.loads(text)
        method, answer = message["method"], {{"id": message["id"]}}
        if method == "Test.stop":
            sys.exit(0)
        if method == "Test.refused":
            answer["error"] = {{"message": "no such command"}}
        else:
            answer["result"] = {{"targetId": "t", "sessionId": "s", "echo": message["params"]}}
        os.write(4, json.dumps(answer).encode() + b"\\0")
"""


@pytest.fixture
def out(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Send the script's output to a temporary folder."""
    folder = tmp_path / "variations"
    monkeypatch.setattr(script, "OUT", folder)
    return folder


class _NoBrowser:
    """Stands in for `Chrome` where the pictures themselves are faked."""

    def __init__(self, path: str) -> None:
        self.path = path

    def __enter__(self) -> "_NoBrowser":
        return self

    def __exit__(self, *_: object) -> None:
        pass


@pytest.fixture
def faked(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, int]]:
    """Fake the build and the browser. Returns the pictures asked for, as they come."""
    taken: list[tuple[str, int]] = []

    def photograph(_: object, built: Path, width: int, picture: Path) -> None:
        taken.append((str(built), width))
        picture.write_bytes(b"picture")

    monkeypatch.setattr(script, "find_chrome", lambda: "chrome")
    monkeypatch.setattr(script, "Chrome", _NoBrowser)
    monkeypatch.setattr(script, "build", lambda folder: folder / "site")
    monkeypatch.setattr(script, "photograph", photograph)
    return taken


def test_it_writes_each_variation_as_it_is_with_no_media(tmp_path: Path) -> None:
    intake = Intake.model_validate_json((script.INTAKES / "copperlark-plumbing.json").read_text())
    expected = [each.site for each in design_variations(intake_facts(intake)).variations]

    folders = script.write_variations("copperlark-plumbing", tmp_path)

    assert [folder.relative_to(tmp_path).as_posix() for folder in folders] == [
        "copperlark-plumbing/1",
        "copperlark-plumbing/2",
        "copperlark-plumbing/3",
    ]
    assert [json.loads((folder / "site.json").read_text()) for folder in folders] == [
        site.model_dump(mode="json") for site in expected
    ]
    assert [list((folder / "media").iterdir()) for folder in folders] == [[], [], []]


def test_it_takes_twelve_pictures_of_the_two_fixtures(
    out: Path, faked: list[tuple[str, int]], capsys: CapSys
) -> None:
    code = script.main([])

    assert code == 0
    assert sorted(path.name for path in out.glob("*.png")) == sorted(
        f"{fixture}-{number}-{width}.png"
        for fixture in ("copperlark-plumbing", "quillfeather-kitchen")
        for number in (1, 2, 3)
        for width in (375, 1280)
    )
    assert len(faked) == 12
    assert "12 pictures taken" in capsys.readouterr().out


def test_a_picture_from_an_earlier_run_does_not_stay(
    out: Path, faked: list[tuple[str, int]]
) -> None:
    out.mkdir()
    (out / "copperlark-plumbing-9-375.png").write_bytes(b"old")

    script.main(["--fixture", "copperlark-plumbing"])

    assert len(faked) == 6
    assert not (out / "copperlark-plumbing-9-375.png").exists()


@pytest.mark.parametrize(
    "argv",
    [
        ["--fixture", "rattlethorn-garage"],
        ["--fixture", "../intakes/copperlark-plumbing"],
        ["client.json"],
    ],
)
def test_nothing_but_the_two_fixtures_can_be_named(argv: list[str], capsys: CapSys) -> None:
    with pytest.raises(SystemExit, match="2"):
        script.main(argv)

    assert "usage:" in capsys.readouterr().err


def test_a_failed_build_stops_the_run(
    out: Path, monkeypatch: pytest.MonkeyPatch, capsys: CapSys
) -> None:
    commands: list[Sequence[str]] = []

    def run(command: Sequence[str], **_: object) -> subprocess.CompletedProcess[str]:
        commands.append(command)
        return subprocess.CompletedProcess(command, 1, "", "the builder's reason")

    monkeypatch.setattr(script, "find_chrome", lambda: "chrome")
    monkeypatch.setattr(script, "Chrome", _NoBrowser)
    monkeypatch.setattr(subprocess, "run", run)

    code = script.main([])

    assert code == 1
    assert "Stopped after 0 pictures" in (err := capsys.readouterr().err)
    assert "the builder's reason" in err
    assert len(commands) == 1
    assert {"build-site", "PREVIEW=1"} <= set(commands[0])
    assert list(out.glob("*.png")) == []


def test_a_computer_without_chrome_is_told_so(
    out: Path, monkeypatch: pytest.MonkeyPatch, capsys: CapSys
) -> None:
    find = script.find_chrome
    monkeypatch.setattr(script, "find_chrome", lambda: find(["/nowhere/chrome"]))

    code = script.main([])

    assert code == 1
    assert "Chrome isn't installed" in capsys.readouterr().err
    assert not out.exists()


# The address


def test_a_site_is_served_on_this_computer_only_until_the_block_ends(tmp_path: Path) -> None:
    (tmp_path / "index.html").write_text("<h1>Hello</h1>")

    with script.serve(tmp_path) as origin:
        address = urlsplit(origin)
        connection = http.client.HTTPConnection("127.0.0.1", address.port or 0, timeout=5)
        connection.request("GET", "/")
        body = connection.getresponse().read()
        connection.close()

    assert address.hostname == "127.0.0.1"
    assert body == b"<h1>Hello</h1>"
    with pytest.raises(ConnectionRefusedError):
        http.client.HTTPConnection("127.0.0.1", address.port or 0, timeout=5).connect()


def test_only_addresses_outside_the_site_are_strangers() -> None:
    origin = "http://127.0.0.1:5000"
    own = [f"{origin}/", f"{origin}/fonts/inter.woff2", "data:image/png;base64,AA", "about:srcdoc"]
    strangers = [
        "https://fonts.example/inter.woff2",
        "http://127.0.0.1:50001/",
        "http://127.0.0.1:5000.example/",
        "wss://live.example/",
    ]

    assert script.outside([*own, *strangers], origin) == strangers


class _Page:
    """Stands in for a `Chrome` with a loaded page."""

    def __init__(self, *extra: str, heading: bool = True) -> None:
        self.extra = extra
        self.heading = heading
        self.sizes: list[tuple[object, object]] = []
        self.requests: list[str] = []

    def send(self, method: str, **params: object) -> dict[str, Any]:
        if method == "Emulation.setDeviceMetricsOverride":
            self.sizes.append((params["width"], params["height"]))
        return {"data": base64.b64encode(b"picture").decode()}

    def open(self, url: str) -> None:
        self.requests = [url, *self.extra]

    def evaluate(self, expression: str) -> object:
        return self.heading if "h1" in expression else 2400


def test_a_picture_is_as_wide_as_asked_and_as_tall_as_the_page(tmp_path: Path) -> None:
    page: Any = _Page()

    script.photograph(page, tmp_path, 375, tmp_path / "shot.png")

    assert page.sizes == [(375, 800), (375, 2400)]
    assert (tmp_path / "shot.png").read_bytes() == b"picture"


@pytest.mark.parametrize(
    ("page", "reason"),
    [
        (_Page("https://tracker.example/x"), "outside 127.0.0.1: https://tracker.example/x"),
        (_Page(heading=False), "no heading"),
    ],
)
def test_a_page_that_is_not_as_it_should_be_gives_no_picture(
    page: Any, reason: str, tmp_path: Path
) -> None:
    with pytest.raises(script.PreviewError, match=reason):
        script.photograph(page, tmp_path, 375, tmp_path / "shot.png")

    assert not (tmp_path / "shot.png").exists()


# The browser


@pytest.fixture
def fake_chrome(tmp_path: Path) -> tuple[str, Path]:
    """A program that answers like Chrome, and the file where it says how it was started."""
    seen = tmp_path / "seen.json"
    program = tmp_path / "chrome"
    program.write_text(FAKE_CHROME.format(python=sys.executable, seen=str(seen)))
    program.chmod(0o755)
    return str(program), seen


def test_chrome_is_stopped_and_its_profile_deleted(fake_chrome: tuple[str, Path]) -> None:
    program, seen = fake_chrome

    with script.Chrome(program) as chrome:
        profile, pid, flags = json.loads(seen.read_text())
        assert chrome.send("Test.echo", text="é" * 70_000)["echo"] == {"text": "é" * 70_000}
        assert Path(profile, "Preferences").exists()

    assert not Path(profile).exists()
    assert chrome._process.pid == pid
    assert chrome._process.returncode is not None
    assert {
        "--disable-background-networking",
        "--disable-component-update",
        "--remote-debugging-pipe",
        "--no-proxy-server",
        "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
    } <= set(flags)
    assert not any(flag.startswith("--remote-debugging-port") for flag in flags)


@pytest.mark.parametrize(
    ("method", "reason"),
    [("Test.refused", "Chrome refused Test.refused: no such command"), ("Test.stop", "stopped")],
)
def test_a_browser_that_fails_is_reported_and_cleaned_up(
    fake_chrome: tuple[str, Path], method: str, reason: str
) -> None:
    program, seen = fake_chrome

    with pytest.raises(script.PreviewError, match=reason), script.Chrome(program) as chrome:
        chrome.send(method)

    assert not Path(json.loads(seen.read_text())[0]).exists()
