"""A thin client for Supabase Auth: its published signing keys.

Supabase signs each user's access token with a private key and publishes the
matching public keys as a JSON Web Key Set (JWKS). The API verifies tokens
against that set, so it never holds a shared secret. This client only fetches
the set; choosing which keys to trust is the caller's job.
"""

import asyncio
import json

import httpx2

JWKS_PATH = "/auth/v1/.well-known/jwks.json"
"""Where a Supabase project publishes its signing keys, under the project URL."""

DEFAULT_DEADLINE_SECONDS = 5.0
"""One deadline for the whole fetch: connecting, sending and reading the body."""

DEFAULT_MAX_BYTES = 64 * 1024
"""The largest key set accepted. A real one is a few kilobytes."""


class AuthServiceUnavailableError(Exception):
    """The signing keys could not be fetched, or the answer was not a key set.

    The message says what went wrong in general terms. It never includes the
    response body.
    """


class SupabaseAuthClient:
    """Fetches a Supabase project's signing keys.

    Args:
        http: The HTTP client to send requests with. The caller owns it and
            closes it.
        project_url: The project's URL, such as `https://<ref>.supabase.co`.
        deadline_seconds: The most the whole fetch may take.
        max_bytes: The largest response body accepted, enforced while reading.
    """

    def __init__(
        self,
        http: httpx2.AsyncClient,
        project_url: str,
        *,
        deadline_seconds: float = DEFAULT_DEADLINE_SECONDS,
        max_bytes: int = DEFAULT_MAX_BYTES,
    ) -> None:
        self._http = http
        self._url = project_url.rstrip("/") + JWKS_PATH
        self._deadline = deadline_seconds
        self._max_bytes = max_bytes

    @property
    def jwks_url(self) -> str:
        """The URL the keys are fetched from."""
        return self._url

    async def fetch_jwks(self) -> dict[str, object]:
        """Fetch the project's JSON Web Key Set.

        Redirects are not followed: the keys must come from the URL configured.

        Returns:
            The key set: a JSON object whose `keys` member is a list.

        Raises:
            AuthServiceUnavailableError: The fetch failed, ran past its
                deadline, was redirected, answered other than 200, sent more
                than `max_bytes`, or sent something other than a key set.
        """
        try:
            async with asyncio.timeout(self._deadline):
                body = await self._read()
        except TimeoutError:
            raise AuthServiceUnavailableError("fetching the signing keys timed out") from None
        except httpx2.HTTPError as error:
            raise AuthServiceUnavailableError(
                f"fetching the signing keys failed: {type(error).__name__}"
            ) from error
        return self._parse(body)

    async def _read(self) -> bytes:
        async with self._http.stream(
            "GET",
            self._url,
            headers={"Accept": "application/json"},
            follow_redirects=False,
        ) as response:
            if response.status_code != httpx2.codes.OK:
                raise AuthServiceUnavailableError(
                    f"the signing keys answered HTTP {response.status_code}"
                )
            body = bytearray()
            async for chunk in response.aiter_bytes():
                body.extend(chunk)
                if len(body) > self._max_bytes:
                    raise AuthServiceUnavailableError(
                        f"the signing keys are larger than {self._max_bytes} bytes"
                    )
            return bytes(body)

    @staticmethod
    def _parse(body: bytes) -> dict[str, object]:
        try:
            document: object = json.loads(body)
        except ValueError:
            raise AuthServiceUnavailableError("the signing keys are not valid JSON") from None
        if not isinstance(document, dict) or not isinstance(document.get("keys"), list):
            raise AuthServiceUnavailableError("the signing keys are not a JSON Web Key Set")
        return {str(name): value for name, value in document.items()}
