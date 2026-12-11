# Vendored from the shared library (libs/test_hooks.py) by `arrow libs sync`:
# family repo: arrow-toolkit, md5 5c0c30f9faa123b96dca70a4bb6a579e. Canonical source of truth; report
# fixes there, not here.
"""The seam's own tests.

Every behaviour here is one a consumer would otherwise get wrong: a tag
that is not declared, a handler that raises, two handlers on one tag, and
a registration that has to be undone.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from libs.hooks import Hooks, registered  # noqa: E402


def test_a_declared_tag_accepts_a_handler() -> None:
    hooks = Hooks(("render.pre",), name="test")
    calls: list[str] = []

    hooks.register("render.pre", lambda: calls.append("fired"))
    hooks.fire("render.pre")

    assert calls == ["fired"]


def test_an_undeclared_tag_refuses() -> None:
    hooks = Hooks(("render.pre",), name="test")

    try:
        hooks.register("render.post", lambda: None)
    except ValueError as exc:
        assert "render.post" in str(exc)
        assert "render.pre" in str(exc)
    else:
        raise AssertionError("an undeclared tag must refuse")


def test_the_decorator_form_registers_too() -> None:
    hooks = Hooks(("render.pre",), name="test")
    calls: list[str] = []

    @hooks.on("render.pre")
    def handler() -> None:
        calls.append("fired")

    hooks.fire("render.pre")

    assert calls == ["fired"]


def test_two_handlers_on_one_tag_both_run_in_order() -> None:
    hooks = Hooks(("render.pre",), name="test")
    calls: list[str] = []

    hooks.register("render.pre", lambda: calls.append("first"))
    hooks.register("render.pre", lambda: calls.append("second"))
    hooks.fire("render.pre")

    assert calls == ["first", "second"]


def test_a_failing_handler_is_contained_and_reported() -> None:
    hooks = Hooks(("render.pre",), name="test")
    calls: list[str] = []

    def boom() -> None:
        raise RuntimeError("the handler broke")

    hooks.register("render.pre", boom)
    hooks.register("render.pre", lambda: calls.append("still ran"))

    errors = hooks.fire("render.pre")

    # The other handler still ran: a failure degrades one lane, not the
    # whole consumer.
    assert calls == ["still ran"]
    assert len(errors) == 1
    assert "RuntimeError" in errors[0]
    assert hooks.last_errors("render.pre") == errors


def test_a_failing_handler_does_not_reach_the_caller() -> None:
    hooks = Hooks(("render.pre",), name="test")
    hooks.register("render.pre", lambda: (_ for _ in ()).throw(ValueError("nope")))

    # fire() returns the errors rather than raising.
    assert hooks.fire("render.pre")


def test_unregister_removes_the_handler() -> None:
    hooks = Hooks(("render.pre",), name="test")
    calls: list[str] = []

    def handler() -> None:
        calls.append("fired")

    hooks.register("render.pre", handler)
    hooks.unregister("render.pre", handler)
    hooks.fire("render.pre")

    assert calls == []


def test_unregistering_a_missing_handler_is_a_no_op() -> None:
    hooks = Hooks(("render.pre",), name="test")

    # Cleanup runs on every path, so it has to be safe to call twice.
    hooks.unregister("render.pre", lambda: None)


def test_the_scoped_form_unregisters_on_exit() -> None:
    hooks = Hooks(("render.pre",), name="test")
    calls: list[str] = []

    with registered(hooks, "render.pre", lambda: calls.append("fired")):
        hooks.fire("render.pre")

    hooks.fire("render.pre")

    assert calls == ["fired"]


def test_clear_drops_one_tag_or_all_of_them() -> None:
    hooks = Hooks(("render.pre", "render.post"), name="test")
    calls: list[str] = []

    hooks.register("render.pre", lambda: calls.append("pre"))
    hooks.register("render.post", lambda: calls.append("post"))

    hooks.clear("render.pre")
    hooks.fire("render.pre")
    hooks.fire("render.post")
    assert calls == ["post"]

    hooks.clear()
    hooks.fire("render.post")
    assert calls == ["post"]


def test_registrations_is_a_copy() -> None:
    hooks = Hooks(("render.pre",), name="test")
    handler = lambda: None  # noqa: E731
    hooks.register("render.pre", handler)

    snapshot = hooks.registrations("render.pre")
    snapshot.clear()

    # The snapshot is a copy, so clearing it does not unregister anything.
    assert len(hooks.registrations("render.pre")) == 1
