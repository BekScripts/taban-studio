"""Tests for `scripts/validate_site_file.py`, the builder's validation step."""

import importlib.util
import json
from pathlib import Path
from types import ModuleType

import pytest

from solise_domain import parse_site_file

pytestmark = pytest.mark.integration

ROOT = Path(__file__).resolve().parents[2]
EXAMPLES = ROOT / "contracts" / "examples"


def _load_script() -> ModuleType:
    spec = importlib.util.spec_from_file_location(
        "validate_site_file", ROOT / "scripts" / "validate_site_file.py"
    )
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


script = _load_script()


@pytest.mark.parametrize("name", ["minimal", "full"])
def test_valid_site_file_is_printed_back_as_json(
    name: str, capsys: pytest.CaptureFixture[str]
) -> None:
    path = EXAMPLES / "valid" / f"{name}.json"

    code = script.main([str(path)])

    captured = capsys.readouterr()
    assert code == 0
    assert captured.err == ""
    printed = json.loads(captured.out)
    expected = parse_site_file(json.loads(path.read_text(encoding="utf-8")))
    assert parse_site_file(printed) == expected


def test_invalid_site_file_lists_its_issues_and_prints_no_json(
    capsys: pytest.CaptureFixture[str],
) -> None:
    code = script.main([str(EXAMPLES / "invalid" / "booking-without-url.json")])

    captured = capsys.readouterr()
    assert code == 1
    assert captured.out == ""
    assert captured.err.startswith("The site file is invalid:\n- ")
    assert "booking_url" in captured.err


def test_missing_file_is_unreadable(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    code = script.main([str(tmp_path / "absent.json")])

    captured = capsys.readouterr()
    assert code == 2
    assert captured.out == ""
    assert "Cannot read the site file" in captured.err


def test_file_that_is_not_json_is_unreadable(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    path = tmp_path / "broken.json"
    path.write_text("{not json", encoding="utf-8")

    code = script.main([str(path)])

    captured = capsys.readouterr()
    assert code == 2
    assert captured.out == ""
    assert "is not JSON" in captured.err
