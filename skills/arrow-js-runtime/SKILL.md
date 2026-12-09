---
name: arrow-js-runtime
description: Use when building Arrow.js UI that mixes reactivity with imperative DOM - floating elements, popovers and menus, positioning, focus and dismissal, measuring rendered geometry, shared reactive state across components, and the runtime traps that pass tsc and fail only in a browser.
---

# Arrow.js runtime patterns

The syntax skill covers templates. This one covers what happens when a
component has to talk to the DOM around it: floating UI, measuring, focus,
and the traps that only show up in a running browser.

## Never store a DOM node in `reactive()`

`reactive()` deep-proxies the object you give it. If you assign a DOM
element to a reactive property, you get back a PROXY of the element, not the
element. Its identity is broken, and geometry reads (`getBoundingClientRect`,
`offsetWidth`) misbehave or the value reads as empty downstream.

Reactive state holds serialisable data: strings, numbers, arrays, plain
objects. DOM elements, class instances and functions live in plain variables
or closures. You only need something in `reactive()` if a template slot
should re-render when it changes; a DOM ref read imperatively never does.

Resolve a trigger element in the handler rather than storing it:

```ts
html`<button @click="${(e: Event) => open((e.target as HTMLElement).closest("[data-menu]"))}">`
```

## Always-mount a floating element, toggle its visibility

A popover rendered through a conditional slot has a commit race. When
`open()` flips true, the nested `html`` is not guaranteed to be in the DOM
by the time `nextTick()` resolves, because Arrow may commit the nested chunk
later. A `document.getElementById("pop")` can then return null and the
positioning silently no-ops.

The fix is to not conditionally create the element at all. Keep the box
ALWAYS MOUNTED and toggle a class:

```ts
html`<div class="menu ${() => (open() ? "" : "is-hidden")}" id="pop">`
```

```css
.menu.is-hidden { display: none; }
```

The element is committed once, at initial mount, so a lookup is always
reliable. There is no commit race to poll around.

## `requestAnimationFrame` is paused in background tabs

This one costs the most time. rAF callbacks do not fire when the tab is not
visible or focused, because the browser throttles rAF to the compositor,
which is paused for background tabs. In an automation tab that is often not
focused, anything that positioned or wired its dismissal inside an rAF
silently never ran, intermittently: it "worked" only when the tab happened
to be foreground.

Use a microtask for anything that must run regardless of visibility:

- positioning after show: `nextTick(place)`
- focus after show: `nextTick(() => el.focus())`
- wiring a dismissal listener: `nextTick(wire)`

Rule: rAF is only for visual animation you are fine skipping while hidden.
For correctness-critical DOM work, use `nextTick`, `queueMicrotask` or
`setTimeout`.

## Drive side effects from an attribute getter, not `watch`

A side-effect-only reactive slot may not re-subscribe. `watch(() => state.x,
cb)` was observed not to re-run its callback for an open/close side effect,
and a trailing side-effect-only content slot did not either.

What does reliably re-run on a reactive change is an ATTRIBUTE EXPRESSION
THAT RETURNS A VALUE. Co-locate the side effect there, because Arrow must
recompute the attribute when the dependency changes:

```ts
html`<div class="${() => { const on = state.open; if (on) place(); return on ? "panel" : "panel is-hidden"; } }">`
```

Guard the side effect so it is idempotent, because the getter may run more
than once per change.

## One stable container per section

A reactive slot that returns a DIFFERENT `html`` object` on each run, and
switches between two distinct template shapes, may not update the DOM. Arrow
diffs the return value and may not know how to swap between structurally
different templates.

The pattern that works: one stable outer container per section, each with a
single reactive slot inside that returns an array (for lists) or a
primitive. Arrow handles `""` versus a template reliably when there is
nothing else to diff against, and it handles array updates reliably inside a
stable container.

## Floating UI: one controller, position fixed, anchor off a rect

For a popover or a menu that must work anywhere inside a shell, with no
required CSS anchor wrapper:

- position off the trigger's `getBoundingClientRect()` with
  `position: fixed`, because viewport coordinates match the rect
- clamp to the viewport bounds, and flip the side on overflow
- reposition on `scroll` and `resize` while open
- tear those listeners down on close
- wire the click-outside and Escape listeners SYNCHRONOUSLY from the
  `nextTick` that positions, because the opening click has already
  dispatched by then, so the handler will not immediately dismiss what it
  opened
- ignore clicks on the trigger element, so a toggle click closes cleanly
  instead of close-then-reopen

## Measuring rendered geometry

Anything drawn over the DOM must be measured from the RENDERED boxes, not
computed from layout rules:

- use `getBoundingClientRect()` for the final rendered box. `clientWidth`
  reports the PRE-SHRINK layout width when the element sits in a flex row,
  so sizing from it makes the browser resample every frame.
- re-measure over several frames after mount and after every update.
  Component heights, webfont swaps and images all shift layout after the
  first paint, and a single rAF pass leaves stale paths.
- watch for `document.fonts.ready` and re-measure when the fonts land.
- guard against a zero-size box before computing ratios.
- observe with a `ResizeObserver` on the elements whose size actually
  matters. Container size changes do not fire `window.resize`.

## Shared reactive state

One `reactive()` object is the single source of truth. Components read it
through getters so they stay in sync without prop drilling.

```ts
export const state = reactive({ selectedId: null as string | null });

export const isSelected = (id: string): boolean => state.selectedId === id;
```

Do not `reactive(props)` a caller's object: that mutates the caller's data.
Copy it first if you need to own it.

## Checklist

- [ ] No DOM nodes, class instances or functions stored in `reactive()`.
- [ ] Floating elements are always mounted and toggled with a class.
- [ ] `nextTick` for position, focus and listener wiring. No rAF for those.
- [ ] Side effects driven from an attribute getter, guarded to be idempotent.
- [ ] One stable container per section, one reactive slot inside it.
- [ ] Geometry measured with `getBoundingClientRect()`, re-measured over
      several frames.
- [ ] `ResizeObserver` on the elements whose size matters.
- [ ] Every listener, observer and timer released on dispose.
