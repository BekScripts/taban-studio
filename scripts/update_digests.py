"""Refresh the image digests pinned under `deploy/` (`make stack-digests`).

Every image is written `name:tag@sha256:…`. This asks each registry what the
tag points at today and rewrites the digests that changed. The tags stay: move
to a newer version by editing the tag, then run this. Afterwards run
`make stack-check`, and open a pull request.

Needs Docker, for `docker buildx imagetools`. It pulls no image.

Usage:
    uv run scripts/update_digests.py [--check]
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import TYPE_CHECKING, Final

if TYPE_CHECKING:
    from collections.abc import Callable, Mapping

DEPLOY: Final = Path(__file__).resolve().parents[1] / "deploy"
FILES: Final = ("compose.yaml", "api.Dockerfile", "studio.Dockerfile")
PINNED: Final = re.compile(r"([a-z0-9][a-z0-9./-]*:[A-Za-z0-9._-]+)@(sha256:[0-9a-f]{64})")


def resolve(image: str) -> str:
    """Ask the registry which digest a tag points at today.

    Args:
        image: The image, as `name:tag`.

    Returns:
        The digest of its index, which covers every processor type.
    """
    found = subprocess.run(  # noqa: S603 — docker, no shell
        ["docker", "buildx", "imagetools", "inspect", image, "--format", "{{json .Manifest}}"],  # noqa: S607 — docker from PATH
        check=True,
        capture_output=True,
        text=True,
        timeout=60,
    ).stdout
    digest = str(json.loads(found)["digest"])
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", digest):
        raise ValueError(f"the registry's answer for {image} has no digest")
    return digest


def pinned_images(texts: Mapping[str, str]) -> set[str]:
    """Name every pinned image in some files' texts."""
    return {match[1] for text in texts.values() for match in PINNED.finditer(text)}


def refresh(text: str, digests: Mapping[str, str]) -> str:
    """Put the current digests into a file's text.

    Args:
        text: The file.
        digests: The digest of each image, by `name:tag`.

    Returns:
        The new text.
    """
    return PINNED.sub(lambda match: f"{match[1]}@{digests[match[1]]}", text)


def main(argv: list[str] | None = None, *, lookup: Callable[[str], str] = resolve) -> int:
    """Refresh every digest, or only say which are old.

    Args:
        argv: Command-line arguments, without the program name.
        lookup: How to resolve an image.

    Returns:
        The process exit code: with `--check`, 1 if a digest is old.
    """
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument("--check", action="store_true", help="change nothing; fail if one is old")
    arguments = parser.parse_args(argv)
    texts = {name: (DEPLOY / name).read_text(encoding="utf-8") for name in FILES}
    images = sorted(pinned_images(texts))
    with ThreadPoolExecutor() as pool:
        digests = dict(zip(images, pool.map(lookup, images), strict=True))
    old = {
        match[1]
        for text in texts.values()
        for match in PINNED.finditer(text)
        if match[2] != digests[match[1]]
    }
    for image in images:
        print(f"{'new digest' if image in old else 'unchanged '}  {image}")
    if not arguments.check:
        for name, text in texts.items():
            (DEPLOY / name).write_text(refresh(text, digests), encoding="utf-8")
        if old:
            print("Now run `make stack-check`, then open a pull request.")
    return 1 if arguments.check and old else 0


if __name__ == "__main__":
    raise SystemExit(main())
