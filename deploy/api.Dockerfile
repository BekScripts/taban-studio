# syntax=docker/dockerfile:1
# The API, and the one-off commands that share its code: migrations and
# accounts. Built from the repository root (see .dockerignore), by
# deploy/compose.yaml. The final stage has Python, the installed packages and
# nothing to build with.

FROM ghcr.io/astral-sh/uv:0.11.7@sha256:240fb85ab0f263ef12f492d8476aa3a2e4e1e333f7d67fbdd923d00a506a516a AS uv

FROM python:3.13-slim-trixie@sha256:8ecf205d1da0963036b80808e1d91b2a92c6eb305ecf9e663b5b4934e33d0f1f AS build
COPY --from=uv /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/opt/taban/venv
WORKDIR /src
COPY pyproject.toml uv.lock README.md ./
COPY packages packages
COPY src src
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-editable --all-packages

FROM python:3.13-slim-trixie@sha256:8ecf205d1da0963036b80808e1d91b2a92c6eb305ecf9e663b5b4934e33d0f1f
RUN python -m pip uninstall --yes --quiet --root-user-action=ignore pip \
    && install -d -o 10001 -g 10001 /var/lib/taban/media
COPY --from=build /opt/taban/venv /opt/taban/venv
COPY deploy/tools /opt/taban/tools
ENV PATH=/opt/taban/venv/bin:/usr/local/bin:/usr/bin:/bin \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1
WORKDIR /opt/taban
USER 10001:10001
CMD ["taban-studio"]
