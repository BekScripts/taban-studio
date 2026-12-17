"""Validate a site file with the solise-domain parser, and print it back as JSON.

The static builder (`make build-site`) calls this before it renders anything,
so Python stays the one authority on what a valid site file is. Runs in the
project environment (no PEP 723 header) because it imports the `solise_domain`
workspace package. It reads one file and changes nothing.

On success, the validated site file goes to stdout as JSON, after any
migrations, and the exit code is 0. An invalid site file prints every issue
with its location to stderr and exits with 1. A file that cannot be read, or
is not JSON, exits with 2.

Usage:
    uv run scripts/validate_site_file.py contracts/examples/valid/full.json
"""

import argparse
import json
import sys
from pathlib import Path

from solise_domain import SiteFileError, parse_site_file

EXIT_INVALID = 1
EXIT_UNREADABLE = 2


def main(argv: list[str] | None = None) -> int:
    """Validate the site file named on the command line.

    Args:
        argv: The arguments, without the program name. Defaults to `sys.argv`.

    Returns:
        The exit code: 0 for a valid site file, 1 for an invalid one, 2 for a
        file that cannot be read as JSON.
    """
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("site_file", type=Path, help="the site file to validate, as JSON")
    args = parser.parse_args(argv)

    try:
        data = json.loads(args.site_file.read_text(encoding="utf-8"))
    except OSError as exc:
        print(f"Cannot read the site file {args.site_file}: {exc.strerror}.", file=sys.stderr)
        return EXIT_UNREADABLE
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        print(f"The site file {args.site_file} is not JSON: {exc}.", file=sys.stderr)
        return EXIT_UNREADABLE

    try:
        site = parse_site_file(data)
    except SiteFileError as exc:
        print(exc, file=sys.stderr)
        return EXIT_INVALID

    print(json.dumps(site.model_dump(mode="json"), ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
