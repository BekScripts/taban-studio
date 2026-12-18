"""Persistence for Solise Digitals: database repositories, migrations, and file storage.

This module is the package's public API. Consumers import from the package root
only::

    from solise_data_access import StaticTeamDirectory

Everything re-exported here is a supported contract. Anything not listed in
`__all__` is internal and may change without a version bump.
"""

from solise_data_access.team import StaticTeamDirectory

__all__ = ["StaticTeamDirectory"]

__version__ = "0.1.0"
