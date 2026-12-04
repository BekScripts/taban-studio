"""The error a site file raises when it cannot be read."""

from dataclasses import dataclass


@dataclass(frozen=True)
class SiteFileIssue:
    """One problem with a site file.

    Attributes:
        location: Where the problem is, in the same format `find_placeholders`
            uses, e.g. `pages[0].sections[2].heading`. Empty for the file as a
            whole.
        message: What is wrong and what to do about it, for a person to read.
    """

    location: str
    message: str

    def __str__(self) -> str:
        """Render as `location: message`, or the message alone for the whole file."""
        return f"{self.location}: {self.message}" if self.location else self.message


class SiteFileError(ValueError):
    """A site file is invalid. `issues` lists every problem found.

    Attributes:
        issues: Each problem, in the order it was found. Never empty.
    """

    def __init__(self, issues: list[SiteFileIssue]) -> None:
        self.issues = tuple(issues)
        lines = "\n".join(f"- {issue}" for issue in self.issues)
        super().__init__(f"The site file is invalid:\n{lines}")
