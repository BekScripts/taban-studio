import pytest
from fastapi.testclient import TestClient

from solise_digitals.app import create_app


@pytest.fixture
def client() -> TestClient:
    return TestClient(create_app())


@pytest.mark.unit
def test_health_returns_ok(client: TestClient) -> None:
    response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


@pytest.mark.unit
def test_unknown_route_returns_404(client: TestClient) -> None:
    response = client.get("/nope")

    assert response.status_code == 404


@pytest.mark.unit
def test_each_call_builds_a_separate_app() -> None:
    assert create_app() is not create_app()
