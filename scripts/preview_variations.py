"""Build the design variations of two fictional fixtures, and photograph their home pages.

For design review: it writes each variation's site file, builds it with
`make build-site … PREVIEW=1`, and takes one full-height picture of its home page
at 375px and at 1280px. Everything goes to `.preview/variations/`, which git
ignores. Running it again replaces what the last run wrote there.

It works on the two fixtures named in `FIXTURES` and nothing else: there is no
option to name a file or a folder, so a client's intake can't be used by mistake.

The pages are served on 127.0.0.1 only, on a free port, to the Chrome already
installed, which runs headless with a throwaway profile and can reach no other
address. A page that asks for one fails the run. Motion is reduced, so no section
is caught half faded in.

The pictures show the site skeleton: a badge wherever a word is still to be
written, and no photos.

Runs in the project environment (no PEP 723 header) because it imports the
`taban_domain` workspace package.

Exit codes: 0 when every picture was taken, 1 when a build, Chrome or a page fails.

Usage:
    uv run scripts/preview_variations.py
    uv run scripts/preview_variations.py --fixture copperlark-plumbing
"""

import argparse
import base64
import contextlib
import functools
import json
import os
import select
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from collections.abc import Callable, Iterator, Sequence
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Final, Self

from taban_domain import Intake, design_variations, intake_facts

ROOT: Final = Path(__file__).resolve().parents[1]
INTAKES: Final = ROOT / "packages/taban-domain/tests/data/intakes"
OUT: Final = ROOT / ".preview" / "variations"

FIXTURES: Final = ("copperlark-plumbing", "quillfeather-kitchen")
"""The fictional businesses it works on: a trade and a restaurant."""

WIDTHS: Final = (375, 1280)
HEIGHT: Final = 800
"""The first screen's height. The picture is as tall as the page."""

CHROMES: Final = (
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
)
"""Where Chrome usually is: the places `@taban/headless-chrome` looks."""

CHROME_FLAGS: Final = (
    "--headless=new",
    "--remote-debugging-pipe",
    "--hide-scrollbars",
    "--no-first-run",
    # As in `@taban/headless-chrome`: no background requests, no component updates.
    "--disable-background-networking",
    "--disable-component-update",
    # Chrome still looks up a few of its maker's addresses with those two. No name
    # resolves here, so neither it nor a page reaches anything but 127.0.0.1.
    "--no-proxy-server",
    "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
)

ANSWER_SECONDS: Final = 30.0
EXIT_SECONDS: Final = 5.0

# Chrome reads DevTools commands on descriptor 3 and answers on 4. This puts the
# pipes there, then becomes Chrome, so the process started is the one to stop.
_TO_CHROME: Final = """
import fcntl, os, sys
reads, writes = (fcntl.fcntl(int(each), fcntl.F_DUPFD, 10) for each in sys.argv[1:3])
os.dup2(reads, 3)
os.dup2(writes, 4)
os.execv(sys.argv[3], sys.argv[3:])
"""


class PreviewError(Exception):
    """The pictures can't be taken. The message says why."""


def write_variations(fixture: str, out: Path) -> list[Path]:
    """Write a fixture's variations as site files, each in a folder of its own.

    Args:
        fixture: One of `FIXTURES`.
        out: The folder for every fixture.

    Returns:
        Each variation's folder, in order: it holds `site.json` and an empty
        `media/`, because a skeleton has no media.
    """
    intake = Intake.model_validate_json((INTAKES / f"{fixture}.json").read_text(encoding="utf-8"))
    folders = []
    for variation in design_variations(intake_facts(intake)).variations:
        folder = out / fixture / str(variation.number)
        (folder / "media").mkdir(parents=True, exist_ok=True)
        (folder / "site.json").write_text(variation.site.model_dump_json(indent=2), "utf-8")
        folders.append(folder)
    return folders


def build(folder: Path) -> Path:
    """Build one variation in preview mode with `make build-site`.

    Args:
        folder: The variation's folder, from `write_variations`.

    Returns:
        The built site's folder.

    Raises:
        PreviewError: The build failed.
    """
    built = folder / "site"
    result = subprocess.run(  # noqa: S603  # our own make target, with fixed arguments
        [  # noqa: S607  # make comes from the developer's PATH, as everywhere here
            "make",
            "--no-print-directory",
            "build-site",
            f"SITE={folder / 'site.json'}",
            f"MEDIA={folder / 'media'}",
            f"OUT={built}",
            "PREVIEW=1",
            "CLEAN=1",
        ],
        cwd=ROOT,
        capture_output=True,
        check=False,
        text=True,
    )
    if result.returncode != 0 or not (built / "index.html").is_file():
        raise PreviewError(f"{_shown(folder)} didn't build.\n{result.stdout}{result.stderr}")
    return built


class _Quiet(SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:  # noqa: A002  # the base's name
        """Print nothing for each request."""


@contextlib.contextmanager
def serve(folder: Path) -> Iterator[str]:
    """Serve a folder on 127.0.0.1, on a free port, until the block ends.

    Args:
        folder: The built site.

    Yields:
        The site's address, such as `http://127.0.0.1:50123`.
    """
    handler = functools.partial(_Quiet, directory=str(folder))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}"
        finally:
            server.shutdown()
            thread.join()


def outside(addresses: Sequence[str], origin: str) -> list[str]:
    """The addresses a page asked for that aren't its own site's.

    Args:
        addresses: Every address requested.
        origin: The site's address, from `serve`.

    Returns:
        The others, except `data:`, `blob:` and `about:` ones, which ask nobody.
    """
    own = (f"{origin}/", "data:", "blob:", "about:")
    return [address for address in addresses if not address.startswith(own)]


def find_chrome(candidates: Sequence[str] = CHROMES) -> str:
    """The first Chrome that is installed.

    Args:
        candidates: Where to look.

    Returns:
        Its path.

    Raises:
        PreviewError: There is none.
    """
    for candidate in candidates:
        if Path(candidate).is_file():
            return candidate
    raise PreviewError("Chrome isn't installed in any of the usual places.")


class Chrome:
    """A headless Chrome with a throwaway profile, driven over its DevTools pipe.

    Use it in a `with` block: leaving the block stops this Chrome, waits for it to
    exit, and deletes the profile. No port is opened.
    """

    def __init__(self, path: str, flags: Sequence[str] = CHROME_FLAGS) -> None:
        self._path = path
        self._flags = flags
        self._buffer = b""
        self._last_id = 0
        self._session: str | None = None
        self._events: list[dict[str, Any]] = []

    def __enter__(self) -> Self:
        """Start Chrome and open a tab."""
        self._profile = Path(tempfile.mkdtemp(prefix="taban-variations-"))
        chrome_reads, self._commands = os.pipe()
        self._answers, chrome_writes = os.pipe()
        try:
            self._process = subprocess.Popen(  # noqa: S603  # the Chrome found above
                [
                    sys.executable,
                    "-c",
                    _TO_CHROME,
                    str(chrome_reads),
                    str(chrome_writes),
                    self._path,
                    f"--user-data-dir={self._profile}",
                    *self._flags,
                    "about:blank",
                ],
                pass_fds=(chrome_reads, chrome_writes),
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        finally:
            os.close(chrome_reads)
            os.close(chrome_writes)
        try:
            target = self.send("Target.createTarget", url="about:blank")["targetId"]
            attached = self.send("Target.attachToTarget", targetId=target, flatten=True)
            self._session = attached["sessionId"]
            self.send("Page.enable")
            self.send("Network.enable")
        except BaseException:
            self._stop()
            raise
        return self

    def __exit__(self, *_: object) -> None:
        """Stop Chrome and delete its profile."""
        self._stop()

    def _stop(self) -> None:
        os.close(self._commands)
        os.close(self._answers)
        for stop in (self._process.terminate, self._process.kill):
            stop()
            with contextlib.suppress(subprocess.TimeoutExpired):
                self._process.wait(EXIT_SECONDS)
                break
        for _ in range(20):
            shutil.rmtree(self._profile, ignore_errors=True)
            if not self._profile.exists():
                return
            time.sleep(0.1)
        raise PreviewError(f"Chrome's throwaway profile is still there: {self._profile}")

    def send(self, method: str, **params: object) -> dict[str, Any]:
        """Send one DevTools command and wait for its answer.

        Args:
            method: The command, such as `Page.navigate`.
            **params: Its parameters.

        Returns:
            The answer's result.

        Raises:
            PreviewError: Chrome refused it, stopped, or didn't answer in time.
        """
        self._last_id += 1
        message: dict[str, object] = {"id": self._last_id, "method": method, "params": params}
        if self._session is not None:
            message["sessionId"] = self._session
        remaining = json.dumps(message).encode() + b"\0"
        try:
            while remaining:
                remaining = remaining[os.write(self._commands, remaining) :]
        except BrokenPipeError:
            raise PreviewError("Chrome stopped.") from None
        reply = self._read_until(lambda each: each.get("id") == self._last_id, method)
        if "error" in reply:
            raise PreviewError(f"Chrome refused {method}: {reply['error']['message']}")
        result: dict[str, Any] = reply["result"]
        return result

    def open(self, url: str) -> None:
        """Go to an address and wait until the page and its fonts have loaded.

        Args:
            url: The address.

        Raises:
            PreviewError: The page didn't load.
        """
        self._events.clear()
        failure = self.send("Page.navigate", url=url).get("errorText")
        if failure:
            raise PreviewError(f"The page didn't load: {failure}")
        if not any(event["method"] == "Page.loadEventFired" for event in self._events):
            self._read_until(lambda each: each.get("method") == "Page.loadEventFired", "the page")
        self.evaluate("document.fonts.ready.then(() => true)")

    def evaluate(self, expression: str) -> object:
        """Evaluate an expression in the page, awaiting a promise.

        Args:
            expression: The JavaScript.

        Returns:
            Its value.
        """
        answer = self.send(
            "Runtime.evaluate", expression=expression, awaitPromise=True, returnByValue=True
        )
        return answer["result"].get("value")

    @property
    def requests(self) -> list[str]:
        """Every address asked for since the last `open`, in order."""
        addresses = []
        for event in self._events:
            params = event["params"]
            if event["method"] == "Network.requestWillBeSent":
                addresses.append(str(params["request"]["url"]))
            elif event["method"] == "Network.webSocketCreated":
                addresses.append(str(params["url"]))
        return addresses

    def _read_until(
        self, wanted: Callable[[dict[str, Any]], bool], waiting_for: str
    ) -> dict[str, Any]:
        """The next message that is wanted. Every event on the way is kept."""
        deadline = time.monotonic() + ANSWER_SECONDS
        while True:
            while b"\0" in self._buffer:
                text, self._buffer = self._buffer.split(b"\0", 1)
                message: dict[str, Any] = json.loads(text)
                if "method" in message:
                    self._events.append(message)
                if wanted(message):
                    return message
            left = deadline - time.monotonic()
            if left <= 0 or not select.select([self._answers], [], [], left)[0]:
                raise PreviewError(f"Chrome didn't answer in time: {waiting_for}.")
            read = os.read(self._answers, 1 << 20)
            if not read:
                raise PreviewError("Chrome stopped.")
            self._buffer += read


def photograph(chrome: Chrome, built: Path, width: int, picture: Path) -> None:
    """Take a full-height picture of a built site's home page.

    Args:
        chrome: The browser.
        built: The built site.
        width: The screen's width, in CSS pixels.
        picture: The PNG to write.

    Raises:
        PreviewError: The page didn't load, asked for something outside its own
            site, or has no heading.
    """
    chrome.send(
        "Emulation.setEmulatedMedia",
        features=[{"name": "prefers-reduced-motion", "value": "reduce"}],
    )
    with serve(built) as origin:
        _resize(chrome, width, HEIGHT)
        chrome.open(f"{origin}/")
        if chrome.evaluate("document.querySelector('h1') !== null") is not True:
            raise PreviewError(f"{_shown(built)} has no heading on its home page.")
        height = chrome.evaluate("document.documentElement.scrollHeight")
        if not isinstance(height, int):
            raise PreviewError(f"{_shown(built)} has no height.")
        _resize(chrome, width, height)
        shot = chrome.send("Page.captureScreenshot", format="png")
        strangers = outside(chrome.requests, origin)
    if strangers:
        raise PreviewError(f"{_shown(built)} asked for something outside 127.0.0.1: {strangers[0]}")
    picture.write_bytes(base64.b64decode(shot["data"]))


def _resize(chrome: Chrome, width: int, height: int) -> None:
    chrome.send(
        "Emulation.setDeviceMetricsOverride",
        width=width,
        height=height,
        deviceScaleFactor=1,
        mobile=False,
    )


def _shown(path: Path) -> str:
    return str(path.relative_to(ROOT)) if path.is_relative_to(ROOT) else path.name


def main(argv: list[str] | None = None) -> int:
    """Build the variations and take their pictures.

    Args:
        argv: The arguments, without the program name. Defaults to `sys.argv`.

    Returns:
        The exit code: 0 when every picture was taken, 1 when something failed.
    """
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument("--fixture", choices=FIXTURES, help="only this fixture (default: both)")
    args = parser.parse_args(argv)
    fixtures = FIXTURES if args.fixture is None else (args.fixture,)

    taken = 0
    try:
        with Chrome(find_chrome()) as chrome:
            for fixture in fixtures:
                for old in OUT.glob(f"{fixture}-*.png"):
                    old.unlink()
                for folder in write_variations(fixture, OUT):
                    built = build(folder)
                    for width in WIDTHS:
                        picture = OUT / f"{fixture}-{folder.name}-{width}.png"
                        photograph(chrome, built, width, picture)
                        print(_shown(picture))
                        taken += 1
    except PreviewError as error:
        print(f"Stopped after {taken} pictures. {error}", file=sys.stderr)
        return 1
    print(f"{taken} pictures taken. No page asked for anything outside 127.0.0.1.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
