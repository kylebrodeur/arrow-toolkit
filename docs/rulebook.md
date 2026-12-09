# Arrow in Labs

The rulebook for writing Arrow.js code. Read it before you write or review a template.

Evidence labels follow the repo rule. **Verified** means read in the pinned Arrow source or pinned by a test in `tools/ci/test/arrow-behavior.test.ts`. **Hypothesis** means observed or reported but not confirmed against the source.

## Version and where the truth lives

- `@arrow-js/core` is pinned **1.0.6** exact. Do not upgrade without re-running the behaviour suite (`test/arrow-behavior.test.ts`) and the guard tests (`test/arrow-guard.test.ts`) and rereading this file.
- The package ships its source in `node_modules/@arrow-js/core/src`: `html.ts` (templates, lists, keys), `reactive.ts` (state, `watch`), `expressions.ts` (the slot pool), `dom.ts` (attribute writes). The README is only the intro. When in doubt, read those files.
- Public API (verified, `src/index.ts`): `html`, `svg`, `reactive`, `watch`, `component`, `pick`, `onCleanup`, `nextTick`. Labs code uses `html`, `reactive` and `watch`. Do not use the short aliases (`t`, `r`, `w`, `c`).

## How Arrow works, in the parts that matter (verified)

1. `html\`...\``returns a template object. Nothing renders until you call it with a parent:`template(parent)`. The call returns the parent. **It does not return an unmount function.**
2. Arrow parses the static text of each distinct template literal once into a `<template>`. Every `${...}` becomes a numbered slot. Slots are either in text position or in an attribute value.
3. A slot value that is a **function** is a binding. Arrow runs it, records the reactive reads, and re-runs only that slot when they change. Any other value is written once at mount (and again only when a parent re-renders this same template with a new value).
4. Template instances ("chunks") are pooled and reused. When a list or slot re-renders and the new template has the **same static text** as an old one, Arrow reuses the old chunk and its DOM, then writes the new slot values into it. Reuse is by position unless the template has a key.
5. The slot values live in one global pool. An `@event` handler is looked up in that pool at the moment the event fires, so a reused chunk always calls its latest handler. A function binding is likewise read from the pool each time it re-runs.
6. Removed chunks release their pool slots. A binding that was already queued to re-run, and whose slot was released, throws `expressionPool[effect] is not a function`.
7. Text slots create text nodes. They never parse HTML. `false`, `null`, `undefined` and `""` render as nothing; `0` renders as `0`.

## The rules

### Templates

- Every reactive read goes inside a function: `${() => state.count}`. A plain `${state.count}` is read once. (Footgun 1.)
- Keep one template shape per slot. Do not return two different `html` templates from one binding and expect a swap to be reliable; give each branch its own slot returning `""` or one template. (Hypothesis, from the obsidian notes; the pinned source does handle shape changes by patching, and we never saw it fail, so treat this as advice. No failure is confirmed.)
- No literal HTML comments inside a template. They break the slot count and throw `Invalid HTML position`. Use a `//` comment in the TypeScript. (Verified by test.)
- Never build the static text of a template from data. Static text is trusted markup. Put data in `${...}` slots only.
- Use `svg\`...\`` for SVG fragments that Arrow builds. For a finished SVG string from our own encoder (the QR code), see the HTML section.

### Attributes and properties

- An attribute expression must be the **whole value**: `class="${cls}"` or `class="${() => cls()}"`. `class="tab ${x}"` throws `Invalid HTML position`. Build the full string in JavaScript. (Verified by test.)
- A whole-value expression that returns `false` removes the attribute. Use it for `hidden`, `disabled`, `aria-current` and `selected`. An empty string keeps the attribute present. (Verified by test.)
- `.name="${...}"` sets a DOM property (`.value`, `.checked`, `.innerHTML`). `value` and `checked` are also set as properties. `:name` is **not** an Arrow 1.0.6 binding: `dom.ts` only knows `.name`, `value`, `checked` and `@event`. A `:disabled` binding writes an attribute literally called `:disabled` and does nothing. Guard: yes (`colon-binding`, V100). (Verified in `dom.ts`.)
- URLs from users or other systems go through a URL sanitizer before they reach `href` or `src`. Arrow escapes quotes in attribute values; it does not block a `javascript:` URL.

### Events

- `@click="${handler}"`. The handler param type is `(event: Event) => void`. A narrower type such as `MouseEvent` is reported to fail `tsc` (hypothesis, from the obsidian notes); our code types the parameter `Event` and narrows inside with `instanceof`.
- A handler may be an inline arrow. Reused chunks always call the newest handler (point 5 above), so closures over loop variables are safe.
- Read the element with `event.currentTarget` or `event.target instanceof ...`. Do not store elements in `reactive` state.

### State

- `reactive({...})` deep-proxies objects and arrays. Mutate through the proxy. Replace arrays by assignment or with `push`, `splice` and the other wrapped mutators.
- **Never store a DOM node, a class instance or a function in `reactive`.** The proxy is not the node, so identity checks and geometry reads break. (Verified by test: `holder.node === node` is false.) Keep DOM references in plain variables.
- Compute derived values as functions (`const done = () => state.items.every(...)`) and call them inside bindings. Do not write derived values back into state on every change.
- `watch(fn, after)` returns `[value, stop]`. Always keep `stop` and call it when the screen goes away. The `watch` calls we checked in the audit keep their `stop`.

### Lists and conditionals

- Render a list with `${() => items.map((item) => html`...`.key(item.id))}`.
- **Give every row a stable key** from the data (an id or a slug). Never use the array index or text that can be edited. Keys must be unique in one list. A row with an input, a textarea, a select, a details element, a focus ring, a timer or an armed button must be keyed by a stable id. (Footgun 5.)
- Index keys are acceptable only for rows that are pure text and buttons whose whole state comes from the data and that never gain DOM-side state.
- A conditional is a function slot that returns a template or `""`, for example a ternary on `open()` whose true branch is an `html` template. Keep the condition and its two branches in one slot. Do not put a function binding for the same value inside the branch if you can compute a plain value instead (Footgun 4).
- A static list (`KEY_HELP.map(...)` outside any function) renders once. It is fine for fixed content with no reactive reads.
- Reorder, filter and remove by changing the data. Never move the DOM nodes by hand.

### Partial templates and components

- A partial is a plain function that returns a template: `function row(item: Item): ArrowTemplate`. Call it inside the binding that renders it. Pass values, or getters when the partial must stay live.
- A function that is passed where a value is expected gets called by Arrow with no arguments. Do not drop a function reference that expects parameters into a text slot (`${renderRow}`). Call it: `${renderRow(item)}`.
- We do not use `component()` in Labs code. If you add it, read `src/component.ts` first and add a test for the lifetime of its state.

### Text and HTML

- `${text}` is always text. User names, answers and AI replies go here and are escaped for free.
- Raw HTML only through `.innerHTML` or `innerHTML =`, and only for markup we generate ourselves from non-user input (the QR SVG from the `uqr` encoder over our own join URL). Mark each such line with `// arrow-ok: reason` (see the guard). Never put a user string, an AI reply or an uploaded file in raw HTML.
- Do not use `insertAdjacentHTML` or `outerHTML =` with data.

### Cleanup and unmounting

- `template(parent)` has no dispose handle. Our views return a function that the router calls (`return () => {...}`). That function must stop every `watch`, clear every timer and interval, remove every global listener (`document.addEventListener`) and abort pending requests. (Verified: emptying the parent by hand does not stop bindings; see the cleanup tests.)
- Arrow itself stops the bindings of a template it removes (a conditional going false, a row leaving a list). Do not call `parent.replaceChildren()` and assume that stopped them.
- `onCleanup` only works inside `component()`. Do not use it in plain view functions.
- Use `nextTick()` when code must see the DOM after a state change (focus a new row). Do not use `requestAnimationFrame` for correctness work: browsers pause it in background tabs. (Hypothesis, widely documented browser behavior, also in the obsidian notes.)

### Mixing Arrow with imperative DOM

- Some parts of an app build DOM by hand with `createElement` and `classList`. That is fine for nodes the code created itself.
- Do not change a node that an Arrow template owns. If a template binds `class`, `hidden` or a text slot, write through state and never through `classList`, `textContent` or `setAttribute`. Arrow skips a write when the new value equals the last value it wrote, so an outside change is never repaired. (Verified in `expressions.ts`: `Object.is` skip.)
- Setting `textContent` on an element removes Arrow's text nodes inside it. Bindings in that element silently stop showing.

## Footguns

Each entry shows a minimal wrong example, why it fails, and the right pattern. "Guard" says whether the arrow-toolkit guard (`guard/arrow-guard.ts`) catches it.

### 1. A plain value where a binding was meant

```ts
html`<span>${state.count}</span>`; // wrong: renders the first value forever
html`<span>${() => state.count}</span>`; // right
```

Why: a non-function slot is written once. Guard: no (cannot tell from syntax). Review for it.

### 2. Partial attribute value, literal comment

```ts
html`<a class="tab ${() => on()}">x</a>`; // wrong: throws "Invalid HTML position"
html`<a class="${() => (on() ? "tab on" : "tab")}">x</a>`; // right
```

Why: Arrow marks slots with comment placeholders and only finds a placeholder that is a whole attribute value. A literal `<!-- -->` adds an extra comment and makes the slot count wrong. Guard: yes (`partial-attribute`, `html-comment`).

### 3. A function in one render and a plain value in another

```ts
html`<p>${live ? () => state.n : state.n}</p>`; // wrong: a reused chunk can print the function's source text
html`<p>${() => (live ? state.n : 0)}</p>`; // right: always a function
```

Why: whether a slot is a binding is decided when its chunk is built. A pooled chunk built for a plain value keeps writing text, so a later function lands in the text node as its source. We reproduced the printed-source symptom in `arrow-behavior.test.ts`. This is the same symptom the Jump to list showed (V75); the Jump to list's own cause was Footgun 4, so treat the match as likely but unproven. Guard: yes for the obvious ternary (`mixed-slot-kind`); a function that returns a function is not caught.

### 4. A function binding inside a list row of a function binding (V50, V75)

Wrong, from the Jump to list before the fix:

```ts
html`<ol>
  ${() =>
    jumpList(session).map((entry) =>
      html`<li>
        <button aria-current="${() => (at().slide === entry.index ? "step" : false)}">
          ${() => jumpList(session)[entry.index]?.name ?? ""}
        </button>
      </li>`.key(entry.index),
    )}
</ol>`;
```

Right:

```ts
html`<ol>
  ${() => {
    const here = at().slide; // read the state once, in the outer binding
    return jumpList(session).map((entry) =>
      html`<li>
        <button aria-current="${here === entry.index ? "step" : false}">${entry.name}</button>
      </li>`.key(entry.index),
    );
  }}
</ol>`;
```

Why (verified by reproduction, mechanism read from source): when the state changes, both the outer list binding and each row's own binding are queued in the same tick. The outer binding re-renders the rows, and rows that leave the list release their slot-pool entries. A row binding that was already queued then runs on a released slot and throws `expressionPool[effect] is not a function`. Arrow's own `runEffect` has no guard for this. In tests the error is an unhandled error that makes vitest exit 1 (V50). `arrow-behavior.test.ts` reproduces it and shows the fix.

The fix is always the same: the outer binding reads the state and passes plain values into the row. The outer binding already re-runs when that state changes, and keyed rows are patched in place, so nothing is lost. Event handlers (`@click`) are not bindings and stay as functions.

Guard: yes (`nested-binding-in-list`) for a `.map` row template with a function binding inside a function binding. Not caught: the same shape built through a helper function in another file.

Related and not reproduced as a failure: a function binding inside a **conditional** template whose condition reads the same state (the Video link in the stage drawer, `href="${() => s.meetingLink ?? ""}"`). The probe in `arrow-behavior.test.ts` showed no error, because that chunk is recycled instead of released. We leave those as they are and list them in the audit. If you see the `expressionPool` error, look there first.

### 5. DOM state on unkeyed or index-keyed rows (V54)

```ts
// wrong: rows are reused by position, so an armed Delete button stays armed on whatever row is now first
html`<ul>
  ${() => rows().map((row) => html`<li><button @click="${arm}">Delete</button></li>`)}
</ul>`;
// right: each row is its own chunk and moves with its data
html`<ul>
  ${() => rows().map((row) => html`<li><button @click="${arm}">Delete</button></li>`.key(row.id))}
</ul>`;
```

Why (verified by test): with no key, Arrow patches row N of the new list into chunk N of the old list. Anything stored on the DOM node (a `data-armed` attribute, a changed label, an input value, focus, an open `<details>`) stays on that position while the data moves. A key makes the chunk follow the data. An index key behaves like no key.

The better pattern is to keep per-row state in `reactive` state keyed by the row id (`state.armed = row.id`) and render it from there. Then a reused chunk is harmless, because every visible fact comes from state. A control that keeps the armed flag on the button is safe only because its rows are keyed by id. Do not copy that pattern for a new control.

Guard: yes for an unkeyed row with an `@handler` or a form element (`unkeyed-stateful-row`). Not caught: an index key on a stateful row, and DOM state added later by other code.

### 6. Stale class after a route change (V69)

```ts
host.querySelector(".page")?.classList.toggle("page--editor", isEditor(path)); // wrong when a template binds this node's class
```

Why: an outside write and an Arrow write disagree. Arrow rewrites a bound `class` only when its expression value changes, so the outside change is never repaired when the bound value happens to stay the same, and Arrow overwrites the outside change when it does change. Put the class in the template: `class="${() => (editor() ? "page page--editor" : "page")}"`, where `editor()` reads route state. Static `class` attributes that no binding owns are safe to toggle (the admin shell root does this and carries an `arrow-ok` note).

Guard: yes for `querySelector(...).classList.add/remove/toggle` (`classlist-on-queried-node`). Not caught: the same through a stored element reference.

### 7. Storing DOM nodes in `reactive`

```ts
const state = reactive({ anchor: null as HTMLElement | null }); // wrong: the proxy is not the element
let anchor: HTMLElement | null = null; // right: a plain variable
```

Guard: yes for a DOM type in the generic of `reactive<...>` (`dom-in-reactive`). Not caught: an `as` cast, as above.

### 8. Raw HTML from data

```ts
el.innerHTML = answer.text; // wrong: script injection
html`<p>${answer.text}</p>`; // right: escaped text
```

Guard: yes (`raw-html`) for `innerHTML`, `outerHTML`, `insertAdjacentHTML` and `.innerHTML` bindings with a non-literal value. Waive a trusted case with `// arrow-ok: reason`.

### 9. Imperative text or class changes on template-owned nodes

`el.textContent = ...` on an element that holds bindings removes their text nodes. `classList` changes fight a bound `class` (Footgun 6). Update state instead. Guard: partly (Footgun 6 only).

### 10. Leaks on unmount

A view that starts a `watch`, `setInterval` or `document.addEventListener` and does not undo it in its returned dispose function keeps running after navigation. Verified by test: emptying the parent does not stop a function binding. Guard: no. Review each view's dispose function against its setup.

## Per-row state: the safe way

1. Put the state in `reactive`, keyed by the row id: `state.armedId`, `state.openIds`, `state.drafts[id]`.
2. Read it in the **outer** binding (`const armed = state.armedId`), and pass a plain value into each row (`data-armed="${armed === row.id ? "yes" : false}"`).
3. Key every row by its id.
4. Handlers write to state (`@click="${() => (state.armedId = row.id)}"`). They never touch the DOM node.
5. Inputs use `.value="${draft}"` plus an `@input` handler that writes the draft back. A keyed row keeps its input alive across re-renders, so the user's typing and focus stay.

## Testing

- Component and view tests run in happy-dom (`// @vitest-environment happy-dom`). Mount with `template(root)`, change state, then `await new Promise((r) => setTimeout(r, 0))` once or twice, because Arrow re-runs bindings in a queued microtask.
- Catch the `expressionPool` class by listening for `process.on("uncaughtException", ...)` around the change. A vitest run that passes its tests but exits 1 means an unhandled error: read the output, do not rerun until green.
- Test list changes: remove the first row, reorder, filter to zero and back, and assert that per-row DOM state (focus, input text, armed flags) follows the data.
- What happy-dom cannot show: layout, size and overflow, CSS (media queries, custom properties, specificity), real focus and scroll behavior, `requestAnimationFrame` pausing, real keyboard and touch events, and any difference between its HTML parser and a browser's. It also does not show a pure paint problem such as a class that is present but styled wrong.
- Browser check for anything visual or focus-related: build and open the admin or a non-client test room in a real browser (Playwright is in `e2e/`, run with `npm run test:e2e`; for a manual look use a local build). Never open a Nielsen room. Check the path you changed: the first load, a route change away and back, a list reorder, and a resize to phone width.
- `tools/ci/test/arrow-guard.test.ts` runs in the normal `npm test`. It fails with `file:line [rule]` when the source has a footgun. Fix it, or add `// arrow-ok: reason` on the flagged line or the line above when the case is deliberate.

## Review checklist for Arrow code

1. Every reactive read is inside `() =>`; no bare state reads in a slot.
2. Every attribute expression is the whole value; no literal `<!-- -->`.
3. Every list row has `.key(<stable id>)`; no index keys on rows that hold DOM or form state.
4. No function binding inside a list row of a function binding; the outer binding computes plain values.
5. A slot is a function in every render or in none.
6. No DOM node, class instance or function stored in `reactive`.
7. No `innerHTML`, `outerHTML` or `insertAdjacentHTML` with data; `.innerHTML` only for our own generated markup, marked `arrow-ok`.
8. URLs from outside go through `sanitizeUrl`.
9. Nothing outside the template writes to a node the template owns (`class`, `textContent`, `hidden`, attributes).
10. Per-row state lives in `reactive` keyed by id, and never on the node.
11. Every `watch`, timer, interval, global listener and request is stopped in the view's dispose function.
12. Handlers are typed `(event: Event) => void`.
13. A test changes the state of the list (remove, reorder, empty) and asserts no uncaught error and no leaked row state.
14. The guard test passes; any `arrow-ok` has a reason that a reviewer accepts.

## What the guard cannot see

- It reads TypeScript syntax only. It does not know types, so it cannot tell a function reference from a value, or a reactive object from a plain one.
- Rows built in one function and used in another file, rows built with `for` loops, and templates passed through helpers are not followed.
- It cannot see timing, leaks, focus or layout.
- It does not check footguns 1, 9 and 10 at all.

## Sources reviewed

This rulebook was assembled from the Arrow.js source, the pinned package
tests, and the behaviour suite in this toolkit. Only rules confirmed
against the pinned source or a test were kept as rules; the rest are
labelled hypothesis.
