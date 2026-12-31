"""A stand-in for the static site builder, for `NodeSiteBuilder`'s tests.

Run as `python fake_builder.py <behaviour> <the builder's options>`. It reads
the options the real builder reads, and does what `<behaviour>` says: build,
refuse, crash, hang, flood its output, and so on.
"""

import json
import os
import signal
import subprocess
import sys
import time
from pathlib import Path


def _option(arguments: list[str], name: str) -> str | None:
    return arguments[arguments.index(name) + 1] if name in arguments else None


def _report(arguments: list[str], outcome: str, **fields: object) -> None:
    path = _option(arguments, "--report")
    assert path is not None
    report = {"outcome": outcome, "reasons": [], "stand_ins": [], "files": []} | fields
    Path(path).write_text(json.dumps(report))


def _site(arguments: list[str]) -> Path:
    out = Path(str(_option(arguments, "--out")))
    out.mkdir()
    (out / "index.html").write_text("<h1>Fictional Falls</h1>\n")
    return out


def _hang(arguments: list[str], *, ignore_term: bool) -> None:
    """Start a child that would outlive us, note both pids, and wait forever."""
    if ignore_term:
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
    child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(600)"])
    pids = Path(str(_option(arguments, "--report"))).with_name("pids")
    pids.write_text(f"{os.getpid()} {child.pid}")
    print("waiting", flush=True)  # noqa: T201
    time.sleep(600)


def main(behaviour: str, arguments: list[str]) -> int:
    """Act as the builder would, the way `behaviour` says."""
    match behaviour:
        case "built":
            out = _site(arguments)
            print(f"build-site: wrote 1 files to {out}")  # noqa: T201
            _report(
                arguments,
                "built",
                stand_ins=[{"media": "van-photo", "storage_key": "clients/a/van.jpg"}],
                files=[{"path": "index.html", "bytes": 25}],
            )
            return 0
        case "built-with-notes":
            _site(arguments)
            message = f'The address "#quote" on / leads nowhere ({_option(arguments, "--site")})'
            note = {"code": "link.broken", "message": message, "location": "pages[0]"}
            _report(arguments, "built", reasons=[note])
            return 0
        case "refused":
            site = _option(arguments, "--site")
            message = f"Cannot publish: business.phone is a placeholder ({site})"
            print(f"build-site: {message}", file=sys.stderr)  # noqa: T201
            reason = {"code": "placeholder", "message": message, "location": "business.phone"}
            _report(arguments, "refused", reasons=[reason])
            return 1
        case "invalid":
            reason = {"code": "media.invalid", "message": "Wrong shape.", "media": "van-photo"}
            _report(arguments, "invalid", reasons=[reason])
            return 1
        case "error":
            _report(arguments, "error", reasons=[{"code": "internal", "message": "boom"}])
            return 1
        case "built-but-failed":
            _site(arguments)
            _report(arguments, "built")
            return 1
        case "no-report":
            return 0
        case "crash":
            raise RuntimeError("the builder fell over")
        case "hang":
            _hang(arguments, ignore_term=False)
        case "hang-ignoring-term":
            _hang(arguments, ignore_term=True)
        case "flood":
            for number in range(20_000):
                print(f"line {number:05d} " + "x" * 20)  # noqa: T201
            print("the last line")  # noqa: T201
            _report(arguments, "invalid", reasons=[{"code": "build", "message": "Flooded."}])
            return 1
        case "environment":
            print(json.dumps(dict(os.environ)))  # noqa: T201
            _report(arguments, "invalid", reasons=[{"code": "build", "message": "Looked."}])
            return 1
        case "arguments":
            print(json.dumps(arguments))  # noqa: T201
            _report(arguments, "invalid", reasons=[{"code": "build", "message": "Looked."}])
            return 1
    raise SystemExit(f"unknown behaviour {behaviour}")


if __name__ == "__main__":
    sys.exit(main(sys.argv[1], sys.argv[2:]))
