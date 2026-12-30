"""Refreshing the pinned image digests."""

from __future__ import annotations

from typing import TYPE_CHECKING

import pytest
import update_digests

if TYPE_CHECKING:
    from pathlib import Path

OLD, NEW = f"sha256:{'a' * 64}", f"sha256:{'b' * 64}"


@pytest.fixture
def deploy(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    (tmp_path / "compose.yaml").write_text(f"image: some/db:17.6@{OLD}\nimage: ours:local\n")
    (tmp_path / "api.Dockerfile").write_text(f"FROM python:3.13@{NEW} AS build\n")
    (tmp_path / "studio.Dockerfile").write_text("# nothing pinned\n")
    monkeypatch.setattr(update_digests, "DEPLOY", tmp_path)
    return tmp_path


@pytest.mark.integration  # writes files
def test_rewrites_only_the_digests_that_changed(deploy: Path) -> None:
    code = update_digests.main([], lookup=lambda _: NEW)

    assert code == 0
    assert (deploy / "compose.yaml").read_text() == (
        f"image: some/db:17.6@{NEW}\nimage: ours:local\n"
    )
    assert (deploy / "api.Dockerfile").read_text() == f"FROM python:3.13@{NEW} AS build\n"


@pytest.mark.integration  # reads files
def test_check_fails_on_an_old_digest_and_changes_nothing(deploy: Path) -> None:
    before = (deploy / "compose.yaml").read_text()

    assert update_digests.main(["--check"], lookup=lambda _: NEW) == 1
    assert (
        update_digests.main(
            ["--check"], lookup={"some/db:17.6": OLD, "python:3.13": NEW}.__getitem__
        )
        == 0
    )
    assert (deploy / "compose.yaml").read_text() == before


@pytest.mark.unit
def test_finds_every_image_deploy_pins() -> None:
    texts = {name: (update_digests.DEPLOY / name).read_text() for name in update_digests.FILES}

    images = update_digests.pinned_images(texts)

    assert len(images) == len({image.split(":")[0] for image in images}) == 8
