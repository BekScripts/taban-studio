import pytest

import taban_domain

pytestmark = pytest.mark.unit


def test_solise_domain_imports() -> None:
    assert taban_domain.__version__
