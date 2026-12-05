import pytest

import solise_domain

pytestmark = pytest.mark.unit


def test_solise_domain_imports() -> None:
    assert solise_domain.__version__
