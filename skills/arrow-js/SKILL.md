---
name: arrow-js
description: Use when writing, reviewing or debugging Arrow.js (@arrow-js/core 1.0.6) code - html`` templates, reactive state, keyed lists, component structure, event and attribute binding, mount/update/dispose lifecycles, and the runtime footguns that pass tsc and fail only at render.
---

# Arrow.js 1.0.6

Arrow is a tiny reactive UI runtime: template literals, reactive state, and
the DOM. This skill is the rulebook. The footguns below are HARD ERRORS at
render, not style nits, so read them before writing a template.

The repo you are in may have its own Arrow skill with project specifics.
That one wins over this file. This one carries the universal rules.

## The API

```ts
import { html, svg, component, reactive, watch, nextTick, onCleanup, pick } from "@arrow-js/core";
```

- `html` - a tagged template. Returns an `ArrowTemplate`, which is callable.
- `svg` - the same, for SVG content.
- `component(factory)` - a reusable component factory. The factory receives
  `props` and returns a template.
- `reactive(data)` - a deep proxy over plain data. `reactive(fn)` is a
  computed.
- `watch(effect, after)` - runs `effect` immediately and again when its
  reactive reads change. Returns `[initialResult, stop]`.
- `nextTick(fn)` - a microtask. Use it after a reactive update when you need
  to observe the rendered DOM.
- `onCleanup(fn)` - valid ONLY inside a `component()` factory.
- `pick(source, ...keys)` - a props subset.

## Templates

```ts
const template = html`<p>${() => state.message}</p>`;
template(root);
```

- Called WITH a parent, it mounts and returns that parent.
- Called WITHOUT a parent, it returns a `DocumentFragment`.
- **It never returns an unmount function.** The host owns disposal.

### Reactive vs static

`${value}` is read ONCE at mount. `${() => value}` is TRACKED: Arrow records
the reactive reads inside the function and re-runs that slot when they change.

Forgetting `() =>` is the number one "why isn't it updating" bug.

### Attributes

An attribute expression must be the ENTIRE attribute value.

```ts
html`<button class="${() => cls()}">`      // right
html`<button class="tab ${() => cls()}">`  // throws Invalid HTML position
```

Returning `false` from an attribute expression REMOVES the attribute.
Returning `""` keeps it present but empty.

```ts
html`<button disabled="${() => busy ? "" : false}">`
```

Property binding uses a leading dot: `html`<input .value="${() => v}">``.

### Events

```ts
html`<button @click="${handler}">`
```

The handler parameter must type as `Event`, not a narrowed subtype.
`(e: MouseEvent) => void` fails to assign (parameter contravariance), so
`tsc` reports TS2345. Type it `Event` and narrow inside. No-arg handlers
are always fine.

### Lists

```ts
html`<ul>${() => state.rows.map((row) => html`<li>${row.label}</li>`.key(row.id))}</ul>`
```

- Key every row that has an event handler or form state, by STABLE DOMAIN ID.
  Never by array index: an index key behaves like no key.
- Keep per-row state in `reactive` state keyed by id, never on the DOM node.

### Text and HTML

`${text}` is always TEXT and is escaped. Raw HTML only through `.innerHTML`
with a literal value, or with a `// arrow-ok: reason` waiver.

## The hard footguns

These pass `tsc` and fail only when the component renders.

1. **No literal HTML comment inside a template.** Arrow uses HTML comments
   as its expression-slot markers, so a literal comment inflates the slot
   count and throws `Invalid HTML position`. Use JS `//` comments OUTSIDE
   the template.

2. **No partial attribute value.** See Attributes above.

3. **No function binding inside a list row of a function binding.** When the
   state changes, the outer binding and each row's binding are queued in the
   same tick. The outer binding re-renders the rows, the rows that leave
   release their slot-pool entries, and a row binding that was already
   queued then runs on a released slot and throws
   `expressionPool[effect] is not a function`.

   The fix is always the same: the outer binding reads the state ONCE and
   passes PLAIN VALUES into the rows.

   ```ts
   // WRONG
   ${() => state.rows.map((row) => html`<li class="${() => pick(row.id)}">`)}
   // RIGHT
   ${() => {
     const current = state.currentId;
     return state.rows.map((row) => html`<li class="${current === row.id ? "on" : ""}">`);
   }}
   ```

   Event handlers in rows are NOT bindings, so they stay as functions.

4. **Never store a DOM node in `reactive()`.** The proxy breaks the node's
   identity, so geometry reads (`getBoundingClientRect`, `offsetWidth`)
   misbehave. Reactive state holds serialisable data only. DOM references
   live in plain variables.

5. **`requestAnimationFrame` is paused in background tabs.** For
   correctness-critical DOM work (position, focus, measure, wire a listener)
   use `nextTick`, `queueMicrotask` or `setTimeout`. rAF is only for visual
   animation you are fine skipping while hidden.

6. **Do not return different template shapes from one slot.** A slot that
   returns a DIFFERENT `html`` object` on each run may not update the DOM,
   because Arrow diffs the return value and cannot swap between
   structurally different templates. Use one stable container per section
   with a single slot inside it.

7. **`el.textContent = ...` on a node that holds bindings removes their
   text nodes.** Update state instead.

8. **An outside `classList` write fights a bound `class`.** Arrow rewrites
   a bound `class` only when its expression value changes, so the outside
   change is never repaired when the bound value stays the same, and Arrow
   overwrites the outside change when it does change. Put the class in the
   template.

## Lifecycle

### Mount

```ts
export function mountThing(root: HTMLElement, props: Props): () => void {
  const template = html`<section>...</section>`;
  template(root);
  return () => { root.replaceChildren(); };
}
```

### Update

Two routes:

- REACTIVE: mutate `reactive()` state. The template re-renders the slot.
- IMPERATIVE: the host calls `update(next)`, which mutates retained
  elements and child handles.

Never `reactive(props)`: that mutates the CALLER's data.

### Dispose

The host owns the disposer, and it must be idempotent. It owns:

- child component disposers
- DOM and global event listeners
- observers and timers
- `watch()` stop functions
- abort controllers and stale-generation guards
- root cleanup (`root.replaceChildren()`)

**`root.replaceChildren()` alone does NOT stop bindings.** Emptied the
parent by hand, the bindings keep running. That is why the disposer has to
stop the watches explicitly.

`onCleanup()` is component-scoped and is not a substitute for the host's
disposer.

## When NOT to use Arrow

- A node the component created itself and owns outright. Imperative DOM is
  correct for a canvas, a chart, a measurement target, or an SVG whose
  geometry is COMPUTED rather than declarative.
- Data-driven SVG where attributes come from a map: `html` cannot iterate an
  attribute map.
- Code that already works. Do not convert a working imperative component for
  stylistic consistency.

The default for a static publishing page is a static Arrow shell plus
imperative updates. Reactivity is for a concrete state-transition problem,
proven with focus, identity, ordering and cleanup tests.

## Review checklist

1. Every reactive read is inside `() =>`; no bare state read in a slot.
2. Every attribute expression is the whole value.
3. Every stateful row is keyed by a stable domain id.
4. No function binding inside a list row of a function binding.
5. No literal HTML comment inside a template.
6. Every `@event` handler parameter types as `Event`.
7. No DOM node in `reactive()`.
8. Every `watch()` stop is retained and called on dispose.
9. The disposer is idempotent and owns every listener, timer and observer.
10. Run the guard: `node <toolkit>/guard/cli.mjs src`.

## The guard

The toolkit ships a static scanner for the footguns it can see:

```sh
node tools/arrow-guard/cli.mjs src stories
```

It flags: `nested-binding-in-list`, `unkeyed-stateful-row`,
`mixed-slot-kind`, `partial-attribute`, `html-comment`, `raw-html`,
`dom-in-reactive`, `classlist-on-queried-node`, `colon-binding`.

Waive a deliberate case with `// arrow-ok: reason` on the flagged line or
the line above it.

The guard reads SYNTAX only. It cannot see types, so it cannot tell a
function reference from a value, and it cannot see a reactive object from a
plain one. It is a floor, not a ceiling.
