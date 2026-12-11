# Vendored from the shared library (libs/hooks.py) by `arrow libs sync`:
# family repo: arrow-toolkit, md5 73218e1c67cd1b2cc6994a2148b7d05c. Canonical source of truth; report
# fixes there, not here.
"""Lifecycle hooks: the family's extension seam.

The contract every Arrow consumer shares (the integration model lives in
each consumer's docs; this module is the mechanism):

- **Closed tag set.** A consumer declares ITS OWN tags when it constructs
  its ``Hooks(tags, name=...)`` instance; registering an undeclared tag
  refuses. The tag list changes only in that consumer's releases - the
  contract is versioned like the wire.
- **Multiple registrations coexist** per tag (call order: registration
  order). One project's hooks build on another's.
- **Errors are contained and reported.** A hook failure degrades that
  consumer, never the system; every fire records its errors per tag
  (``last_errors(tag)``).
- **Two registration forms**: the decorator ``@on(tag)`` and the dynamic
  ``register(tag, fn)``; both share one registry.
- **Stdlib only.** No framework; any consumer can use it anywhere.

WHY THIS EXISTS.

Without a seam, the only way a project customizes a vendored Arrow tool is
to edit the vendored copy. The drift guard then refuses the copy, and the
project is stuck: it cannot ship and it cannot upgrade. With a seam, the
project registers a hook in its own overlay, and the public repos never
change.

The rule that follows from it: **one consumer's rule is one consumer's
rule.** A project that wants a behaviour the family does not have writes
it in its own overlay. The family changes only when a behaviour is wrong
for every consumer, and not otherwise.
"""

from __future__ import annotations

import contextlib
from collections.abc import Callable
from typing import Any

Registry = dict[str, list[Callable[..., Any]]]


class Hooks:
    """One hook space per consumer (a project, an overlay, or a test)."""

    def __init__(self, tags: tuple[str, ...], name: str = "hooks") -> None:
        self._tags = tuple(tags)
        self._name = name
        self._registry: Registry = {tag: [] for tag in self._tags}
        self._last_errors: dict[str, list[str]] = {tag: [] for tag in self._tags}

    # -- identity --------------------------------------------------------------

    @property
    def name(self) -> str:
        return self._name

    @property
    def tags(self) -> tuple[str, ...]:
        return self._tags

    # -- registration ----------------------------------------------------------

    def register(self, tag: str, fn: Callable[..., Any]) -> Callable[..., Any]:
        """Add a handler for a declared tag; returns fn (doubles as a manual form)."""
        self._require_tag(tag)
        self._registry[tag].append(fn)
        return fn

    def unregister(self, tag: str, fn: Callable[..., Any]) -> None:
        """Remove a handler; a missing handler is a no-op (idempotent cleanup)."""
        self._require_tag(tag)
        if fn in self._registry[tag]:
            self._registry[tag].remove(fn)

    def on(self, tag: str) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
        """Decorator form: ``@hooks_instance.on("render.pre")``.

        The decorated function is returned unchanged, so it stays callable
        directly and the decorator does not change what the function is.
        """
        self._require_tag(tag)

        def _wrap(fn: Callable[..., Any]) -> Callable[..., Any]:
            self._registry[tag].append(fn)
            return fn

        return _wrap

    def _require_tag(self, tag: str) -> None:
        if tag not in self._registry:
            raise ValueError(f"{self.name}: unknown hook tag {tag!r}; tags: {sorted(self._registry)}")

    # -- firing ----------------------------------------------------------------

    def fire(self, tag: str, *args: Any) -> list[str]:
        """Run a tag's handlers in order; contain + record errors; return error strings.

        A handler that raises does not stop the others and does not reach
        the caller. The errors are returned and recorded, so a health check
        can report them and the consumer degrades rather than dies.
        """
        self._require_tag(tag)
        errors: list[str] = []
        for fn in list(self._registry[tag]):
            try:
                fn(*args)
            except Exception as exc:  # noqa: BLE001 - containment is the point
                errors.append(f"{getattr(fn, '__name__', fn)}: {type(exc).__name__}: {exc}")
        self._last_errors[tag] = errors
        return errors

    def last_errors(self, tag: str) -> list[str]:
        """The latest fire()'s errors for a tag (for health-style reporting)."""
        self._require_tag(tag)
        return list(self._last_errors[tag])

    def registrations(self, tag: str) -> list[Callable[..., Any]]:
        """Current handlers for a tag (copy; for introspection/health)."""
        self._require_tag(tag)
        return list(self._registry[tag])

    # -- test seam -------------------------------------------------------------

    def clear(self, tag: str | None = None) -> None:
        """Drop registrations (one tag or all) + error memory."""
        if tag is None:
            for name in self._registry:
                self._registry[name] = []
                self._last_errors[name] = []
            return
        self._require_tag(tag)
        self._registry[tag] = []
        self._last_errors[tag] = []


@contextlib.contextmanager
def registered(hooks: Hooks, tag: str, fn: Callable[..., Any]):
    """Scoped registration for tests/one-off wiring; unregisters on exit."""
    hooks.register(tag, fn)
    try:
        yield fn
    finally:
        hooks.unregister(tag, fn)
