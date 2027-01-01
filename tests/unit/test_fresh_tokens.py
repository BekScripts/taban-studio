"""No test module makes a sign-in token when it is imported.

pytest imports every module before it runs the first test. A token made then is
as old as the run when a test sends it, and a run on a busy computer outlives
the token's ten minutes: the tests left by then all get `auth.token_expired`.

This reads the source, so it needs no slow run to notice. A call counts if it is
named `.token(`, or if it is to a function, method or class of the tests' own
that makes a token in turn. What runs at import is everything except the bodies
of functions and lambdas: decorator arguments and default values run too.
"""

from __future__ import annotations

import ast
from pathlib import Path
from typing import TYPE_CHECKING, Final

import pytest

if TYPE_CHECKING:
    from collections.abc import Iterator, Mapping

pytestmark = pytest.mark.unit

ROOT: Final = Path(__file__).resolve().parents[2]

type Function = ast.FunctionDef | ast.AsyncFunctionDef
type Maker = tuple[str, str]
"""Something that makes a token when called: its module's name and its own."""

METHOD: Final = "(method)"
"""Stands in for the module of a method: a call doesn't say whose it is."""


def _runs_with(node: ast.AST) -> Iterator[ast.AST]:
    """Yield the nodes that run when `node` does, so not the functions' bodies in it."""
    yield node
    if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.Lambda):
        defaults = [*node.args.defaults, *(d for d in node.args.kw_defaults if d is not None)]
        decorators = [] if isinstance(node, ast.Lambda) else node.decorator_list
        children: list[ast.expr] = [*decorators, *defaults]
        for child in children:
            yield from _runs_with(child)
    else:
        for part in ast.iter_child_nodes(node):
            yield from _runs_with(part)


def _imports(tree: ast.Module) -> dict[str, Maker]:
    """Map each imported name to its module and its name there ("" for a module itself)."""
    found: dict[str, Maker] = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module is not None:
            for alias in node.names:
                found[alias.asname or alias.name] = (node.module, alias.name)
        elif isinstance(node, ast.Import):
            for alias in node.names:
                found[alias.asname or alias.name] = (alias.name, "")
    return found


def _called(call: ast.Call, module: str, imports: Mapping[str, Maker]) -> Maker | None:
    """Say what a call is to, or None if its source doesn't name it."""
    match call.func:
        case ast.Name(id=name):
            return imports.get(name, (module, name))
        case ast.Attribute(value=ast.Name(id=owner), attr=name) if owner in imports:
            source, member = imports[owner]
            return (source, name) if member == "" else (METHOD, name)
        case ast.Attribute(attr=name):
            return METHOD, name
    return None


def _definitions(module: str, tree: ast.Module) -> Iterator[tuple[Maker, ast.AST]]:
    """Yield everything in a module that can be called, with the code that then runs."""
    methods: set[ast.AST] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.ClassDef):
            for member in node.body:
                if isinstance(member, ast.FunctionDef | ast.AsyncFunctionDef):
                    methods.add(member)
                    yield (METHOD, member.name), member
                    if member.name in {"__init__", "__post_init__"}:
                        yield (module, node.name), member
        elif isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef) and node not in methods:
            yield (module, node.name), node
        elif isinstance(node, ast.Assign) and isinstance(node.value, ast.Lambda):
            for target in node.targets:
                if isinstance(target, ast.Name):
                    yield (module, target.id), node.value


def tokens_made_at_import(sources: Mapping[str, str]) -> list[str]:
    """Find each call that makes a token while its module is imported.

    Args:
        sources: The source of every module to read, by path. Modules import
            each other by file name, as pytest's `pythonpath` lets them.

    Returns:
        `path:line` for each, in order.
    """
    trees = {path: ast.parse(source, path) for path, source in sources.items()}
    imports = {path: _imports(tree) for path, tree in trees.items()}

    def calls(path: str, nodes: Iterator[ast.AST]) -> set[tuple[Maker, int]]:
        found = (
            (_called(node, Path(path).stem, imports[path]), node.lineno)
            for node in nodes
            if isinstance(node, ast.Call)
        )
        return {(maker, line) for maker, line in found if maker is not None}

    uses = [
        (made, {maker for maker, _ in calls(path, ast.walk(code))})
        for path, tree in trees.items()
        for made, code in _definitions(Path(path).stem, tree)
    ]
    makers: set[Maker] = {(METHOD, "token")}
    while more := {made for made, used in uses if used & makers} - makers:
        makers |= more

    return [
        f"{path}:{line}"
        for path, tree in trees.items()
        for line in sorted(
            {line for maker, line in calls(path, _runs_with(tree)) if maker in makers}
        )
    ]


def test_no_test_module_makes_a_token_at_import() -> None:
    files = sorted([*ROOT.glob("tests/**/*.py"), *ROOT.glob("packages/*/tests/**/*.py")])
    sources = {str(file.relative_to(ROOT)): file.read_text(encoding="utf-8") for file in files}

    found = tokens_made_at_import(sources)

    assert {"tests/auth_kit.py", "packages/taban-domain/tests/conftest.py"} <= sources.keys()
    assert found == [], "make the token inside the test, or in a helper the test calls"


KIT: Final = """
class Issuer:
    def token(self): return "signed"
    def headers(self): return bearer(self.token())
class SignedIn:
    def __init__(self): self.headers = signed_in()
def bearer(token): return {"Authorization": token}
def signed_in(): return bearer(Issuer().token())
def twice_removed(): return signed_in()
"""


@pytest.mark.parametrize(
    "source",
    [
        "AUTH = bearer(ISSUER.token())",
        "AUTH: dict[str, str] = bearer(Issuer().token(lifetime=600))",
        "if True:\n    AUTH = ISSUER.token()",
        "TOKENS = [ISSUER.token() for _ in range(2)]",
        "class Case:\n    auth = ISSUER.token()",
        "@pytest.mark.parametrize('auth', [ISSUER.token()])\ndef test_it(auth): ...",
        "def call(auth=ISSUER.token()): ...",
        "def call(*, auth=ISSUER.token()): ...",
        "call = lambda auth=ISSUER.token(): auth",
        "def auth(): return ISSUER.token()\nAUTH = auth()",
        "auth = lambda: ISSUER.token()\nAUTH = auth()",
        "AUTH = ISSUER.headers()",
        "from auth_kit import signed_in\nAUTH = signed_in()",
        "from auth_kit import signed_in as auth\nAUTH = auth()",
        "from auth_kit import twice_removed\nAUTH = twice_removed()",
        "from auth_kit import SignedIn\nKIT = SignedIn()",
        "import auth_kit\nAUTH = auth_kit.signed_in()",
        "import auth_kit as kit\nAUTH = kit.signed_in()",
    ],
)
def test_finds_a_token_made_at_import(source: str) -> None:
    found = tokens_made_at_import({"tests/auth_kit.py": KIT, "tests/test_it.py": source})

    assert [place.rpartition(":")[0] for place in found] == ["tests/test_it.py"]


@pytest.mark.parametrize(
    "source",
    [
        "ISSUER = Issuer()",
        "AUTH = bearer('not-a-token')",
        "def auth(): return bearer(ISSUER.token())",
        "def test_it(): get(headers=bearer(ISSUER.token()))",
        "@pytest.fixture\ndef auth(): return ISSUER.token()",
        "class Kit:\n    def get(self): return ISSUER.token()",
        "@pytest.mark.parametrize('auth', [lambda: ISSUER.token()])\ndef test_it(auth): auth()",
        "def signed_in(): return 'not the kit helper'\nNAME = signed_in()",
    ],
)
def test_lets_a_token_made_when_used_through(source: str) -> None:
    found = tokens_made_at_import({"tests/auth_kit.py": KIT, "tests/test_it.py": source})

    assert found == []
