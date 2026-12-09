---
name: arrow-js-api
description: Reference for the @arrow-js/core 1.0.6 public API - exact signatures for html, svg, component, reactive, watch, nextTick, onCleanup and pick, with the verified behaviours that are easy to get wrong and the source files that prove each one.
---

# @arrow-js/core 1.0.6 API reference

Authority: the installed `@arrow-js/core@1.0.6` declarations, source, and
bundled package tests. This skill records verified behaviour.

## Templates

```ts
const template = html`<p>${() => state.message}</p>`;
template(root);
```

`html()` returns a callable `ArrowTemplate`:

- Called with a parent, it mounts and returns that parent.
- Called without a parent, it returns a `DocumentFragment`.
- It does NOT return an unmount or dispose function.

A function expression in a template slot re-runs when its reactive reads
change. Direct interpolation of a previously read primitive captures that
value and is not a live dependency.

Property and event bindings, and dynamic expressions, are Arrow-owned only
while the corresponding template chunk remains Arrow-managed. The page host
still retains an explicit disposer.

## Reactive state

```ts
const state = reactive({
  selectedId: null as string | null,
  rows: [] as Row[],
});
```

Arrow proxies nested objects and arrays. Mutate only state the component
owns; never wrap or mutate incoming props.

Supported array mutators are wrapped and notify observers:

```text
push, pop, shift, unshift, splice, sort, copyWithin, fill, reverse
```

Non-mutating array methods require assignment of their result:

```ts
state.rows = state.rows.filter((row) => row.id !== removedId);
```

Avoid `delete state.rows[index]`, which creates a hole. Replace a
discriminated object as one value when that is clearer than several nested
assignments.

## Stable keyed identity

Dynamic rows and templates may be keyed:

```ts
${() => state.rows.map((row) => RowComponent(row).key(row.id))}
```

Use immutable domain identity. Do NOT key by array index, mutable status,
label, or a value that intentionally changes during editing. Browser-test
reorder and filter behaviour when focus, selection, input state, or child
resources must follow the same item.

## Components

`component()` creates an Arrow component-call factory; it does NOT create
the host's imperative mount handle. Use it for an Arrow-owned stateful
subtree with a clear reactive lifetime. Keep the outer adapter compatible
with the page's explicit mount/update/dispose contract.

## Watch

`watch()` performs an initial run and returns `[initialResult, stop]`.
Reactive reruns are queued through Arrow's effect scheduling.

Use it for imperative bridges, not routine template binding:

- synchronizing an imperative overlay or chart
- emitting derived dirty state
- debounced draft persistence

Store every `stop` and invoke it during disposal.

## Cleanup

`onCleanup(fn)` is valid only while constructing an Arrow component.
Outside a component context it throws. Use it for resources owned by that
component chunk, including a `watch` stop.

Do NOT rely on component cleanup as the only host cleanup. Hosts often clear
their root imperatively; external DOM removal is not proof that Arrow
destroyed every managed chunk. The returned page disposer remains
authoritative.

## NextTick

Use `nextTick()` after a reactive update when code must observe the
rendered DOM, for example focusing a newly inserted row or scrolling it into
view. It is unnecessary for ordinary reactive reads and writes, and it
resolves immediately when Arrow has no queued work.

## Source evidence

Resolve these paths under `node_modules/@arrow-js/core/` from the repo
root, after dependencies are installed:

| What | File |
|---|---|
| Public declarations | `dist/index.d.ts` |
| Template construction and rendering | `src/html.ts` |
| Reactive proxies, array wrappers, watch | `src/reactive.ts` |
| Component behavior | `src/component.ts` |
| `onCleanup` and `nextTick` | `src/common.ts` |
| Keyed behavior | `src/__tests__/component.spec.ts`, `src/__tests__/html.spec.ts` |
