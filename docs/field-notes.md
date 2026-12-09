# Arrow.js - field notes & gotchas

Practical, hard-won notes for building real UI with `@arrow-js/core` (v1.0.6).
These are **runtime** traps that typecheck clean and only surface when the
component actually renders or interacts - the kind of thing that costs an
afternoon if you don't know it.

This complements two other references in the toolkit:

- **Template footguns** (literal HTML comments, partial attribute values, reactive
  `() =>` vs static, `Event` handler typing) - the `arrow-js` skill.
- **Integration patterns** (mount/unmount, lifecycle, shared state) - the
  `arrow-js-runtime` skill.

The notes below are the ones discovered building a `Popover` primitive (floating
UI: positioning, dismiss, focus) and are additive to the above.

---

## 1. Never store a DOM node in `reactive()`

`reactive()` deep-proxies the object you give it. If you assign a DOM element to a
reactive property, you get back a **Proxy of the element**, not the element - its
identity is broken and geometry reads (`getBoundingClientRect()`, `offsetWidth`)
misbehave or the value reads as empty downstream.

```ts
// BROKEN - the anchor comes back proxied; positioning silently no-ops
const s = reactive({ open: false, anchor: null as HTMLElement | null })
button.onClick = (e) => { s.anchor = e.target.closest("button"); s.open = true }
// later: place(el, s.anchor)  // s.anchor is a Proxy → getBoundingClientRect wrong

// CORRECT - keep DOM refs in a plain closure variable
const s = reactive({ open: false })
let anchor: HTMLElement | null = null           // NOT reactive
button.onClick = (e) => { anchor = (e.target as HTMLElement).closest("button"); s.open = true }
```

**Rule:** reactive state holds serialisable data (strings, numbers, arrays,
plain objects). DOM elements, class instances, and other non-data references live
in plain variables/closures. You only need something in `reactive()` if a template
slot should re-render when it changes - a DOM ref read imperatively never does.

Related: resolve a trigger element in the handler with `e.target.closest("…")`
(robust regardless of which inner span was clicked), and type the handler param as
`Event` (Arrow rejects narrowed subtypes - template footgun #4).

---

## 2. Don't conditionally create a floating element - always-mount it and toggle `is-hidden`

A popover renders through a conditional slot:

```ts
html`${() => open() ? html`<div id="pop">…</div>` : ""}`
```

When `open()` flips true, that nested `html\`\`` is **not guaranteed to be in the
DOM by the time `nextTick()` resolves** - Arrow may commit the nested chunk later,
so `document.getElementById("pop")` can return `null` and your positioning silently
no-ops. **Do not** try to solve this by polling with `requestAnimationFrame` - see
§3, rAF is paused in background tabs.

The robust fix is to **not conditionally create the element at all.** Keep the box
**always mounted** and toggle visibility with a reactive `is-hidden` class. The
element is committed once, at initial mount, so `getElementById` is always reliable
- there is no commit race to poll around.

```ts
// class getter reliably re-runs on isOpen (see §3); it also schedules positioning.
const classFor = () => {
  const open = isOpen()
  if (open) void nextTick(place)   // element already exists → nextTick is safe
  else teardown()
  return open ? base : `${base} is-hidden`
}
html`<div id="${id}" class="${classFor}">…body…</div>`   // NOT wrapped in a conditional
```

```css
.popover.is-hidden { display: none; }
```

---

## 3. `requestAnimationFrame` is paused in background/unfocused tabs

This one cost the most time. **`requestAnimationFrame` callbacks do not fire when
the tab is not visible/focused** (the browser throttles rAF to the compositor,
which is paused for background tabs). An automation or preview tab is often not
focused, and a pane may be inactive - so any popover that positioned or wired
its dismiss inside a rAF **silently never ran**,
intermittently (it "worked" only when the tab happened to be foreground).

Use a **microtask** for anything that must run regardless of visibility:

- Positioning after show → `nextTick(place)` (Arrow's microtask; fires always).
- Dismiss listeners → add them **synchronously** when you position (by then the
  opening click has already dispatched - see below), not deferred to a frame.

```ts
// BAD - never fires in a background tab
requestAnimationFrame(() => { placePopover(el); document.addEventListener("mousedown", onOutside, true) })

// GOOD - microtask fires regardless of visibility
void nextTick(() => { placePopover(el); document.addEventListener("mousedown", onOutside, true) })
```

Rule: rAF is only for visual animation you're fine skipping while hidden. For
correctness-critical DOM work (position, focus, measure, wire listeners), use
`nextTick` / `queueMicrotask` / `setTimeout`.

---

## 4. A side-effect-only reactive slot may not re-subscribe - drive it from an attribute getter

`watch(() => state.x, cb)` was observed **not** to re-run its callback for an
open/close side-effect. A trailing side-effect-only content slot didn't either:

```ts
// Did NOT re-run on isOpen change in testing:
html`<div …></div>${() => { if (isOpen()) schedule(); else teardown(); return "" }}`
```

What *does* reliably re-run on a reactive change is an **attribute expression that
returns a value** (a `class`/`style` getter). Co-locate the open/close side effect
there - it runs every time the dependency changes because Arrow must recompute the
attribute:

```ts
const classFor = () => {
  const open = isOpen()
  if (open) void nextTick(place); else teardown()   // side effect
  return open ? base : `${base} is-hidden`           // and the value Arrow needs
}
```

Guard the side effect so it's idempotent (dismiss bound once; `place` re-checks
`isOpen()` before acting) - the getter may run more than once per change.

---

## 5. Floating UI: one controller, `position: fixed`, anchor off a rect

For popovers/menus that must work **anywhere inside a shell** (no required CSS
anchor-wrapper), position off the trigger's `getBoundingClientRect()` with
`position: fixed` (viewport coords match the rect), clamp to the bounds, and flip
side on overflow. Reposition on `scroll`/`resize` while open; tear those listeners
down on close. Wire the click-outside/Escape listeners **synchronously from the
nextTick that positions** (the opening click has already dispatched by then, so it
won't self-dismiss), and ignore clicks on the trigger element so a toggle click
closes cleanly instead of close-then-reopen. Keep the positioning logic in one controller
so it can be tested on its own.

---

## 6. Don't return different template structures from one reactive slot

A reactive slot `${() => ...}` that returns a *different `html\`\`` object* on each
run - switching between two distinct template shapes - may not update the DOM when
the reactive value changes, because Arrow diffs the return value and may not know
how to swap between structurally-different templates.

```ts
// UNRELIABLE - returns two completely different templates based on condition
${() => {
  if (q) return EmptyState({...});             // template shape A
  return html`${SectionLabel(...)}${rows}`;    // template shape B - may not swap
}}

// RELIABLE - separate slots, each with a stable shape
${() => q ? EmptyState({...}) : ""}           // A or nothing
${() => q ? "" : html`${SectionLabel(...)}${rows}`}  // B or nothing
<div>${() => rows.map(...)}</div>              // stable wrapper; array updates well
```

The pattern that works: one stable **outer container per section**, each with a
single reactive slot inside that returns an array (for lists) or a primitive/simple
expression. Arrow handles `"" vs template` reliably when there's nothing else to
diff against; it handles `array` updates reliably inside a stable container.

---

## Checklist

- [ ] No DOM nodes, class instances, or functions stored in `reactive()`.
- [ ] Floating elements are **always mounted** + toggled with an `is-hidden` class, not conditionally created.
- [ ] Correctness-critical DOM work uses `nextTick`/microtask, **never `requestAnimationFrame`** (paused in background tabs).
- [ ] Open/close side effects run from an attribute (class) getter, not a side-effect-only slot or `watch`; guarded to be idempotent.
- [ ] Event handlers typed `(e: Event)`; trigger elements resolved via `e.target.closest(...)`.
- [ ] Floating elements use the shared positioning + dismiss controller, not per-component listeners.
- [ ] Conditional sections use separate reactive slots (each `"" vs one template`), never one slot switching between two template shapes.
