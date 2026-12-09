# Arrow Toolkit

[![Check](https://github.com/kylebrodeur/arrow-toolkit/actions/workflows/check.yml/badge.svg)](https://github.com/kylebrodeur/arrow-toolkit/actions/workflows/check.yml)
[![npm](https://img.shields.io/npm/v/@arrow-js/core.svg)](https://www.npmjs.com/package/@arrow-js/core)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

The Arrow.js (`@arrow-js/core` 1.0.6) guard, behaviour pins and conventions
skills, as one installable toolkit.

Arrow's footguns are hard runtime errors that pass `tsc` and fail only when
the component renders. That makes them exactly the kind of thing a
convention cannot enforce by itself, so this toolkit ships a static scanner
for the ones the scanner can see, a test suite that pins the real runtime
behaviour, and the skills that explain what to do about the rest.

## Quickstart

```sh
# Add the gate to a repo.
node scripts/install.mjs /path/to/repo

# Run it.
cd /path/to/repo && node tools/arrow-guard/cli.mjs src stories
```

## What is in it

| Path | What it is |
|---|---|
| `guard/arrow-guard.ts` | The static scanner. Nine rules for the Arrow 1.0.6 footguns. |
| `guard/cli.mjs` | The command-line runner. Exit code 1 when there is a finding, so it works as a gate. |
| `test/arrow-guard.test.ts` | A case per rule, so a change to the guard cannot silently stop catching something. |
| `test/arrow-behavior.test.ts` | A pin of the real Arrow 1.0.6 runtime semantics. |
| `test/template-footguns.test.mjs` | The template-scanning guards, on the plain Node test runner so a repo needs no framework to run them. |
| `skills/arrow-js/` | The rulebook: templates, reactivity, lists, lifecycle, and the footguns. |
| `skills/arrow-js-runtime/` | The runtime half: floating UI, positioning, focus, measuring, and the traps that only show up in a browser. |
| `skills/arrow-js-api/` | The 1.0.6 API reference, with the source file that proves each behaviour. |
| `scripts/install.mjs` | The installer. |

## Installing it into a repo

```sh
node scripts/install.mjs /path/to/repo
```

That copies the guard into `tools/arrow-guard/`, installs the three skills
into `.omp/skills/`, adds a `check:arrow` script to `package.json`, and
writes `tools/arrow-guard/UPSTREAM.md` so the vendored copy says where it
came from and when.

Options:

| Flag | What it does |
|---|---|
| `--skills <dest>` | Where the skills go. Default `.omp/skills`. |
| `--no-scripts` | Do not touch `package.json`. |
| `--dry-run` | Print what would happen and change nothing. |

**The installer does not change the repo's pipeline.** It adds a script and a
directory. Wiring `check:arrow` into the repo's `check` and its CI is a
decision about that repo, and the guard only fails when it is actually run.

## Running the guard

```sh
node tools/arrow-guard/cli.mjs src stories
```

With no arguments it scans `src`.

## The rules

| Rule | What it catches |
|---|---|
| `nested-binding-in-list` | A function binding inside a list row of a function binding. Throws `expressionPool[effect] is not a function` at runtime. |
| `unkeyed-stateful-row` | A row with an event handler or form state that has no key. |
| `mixed-slot-kind` | A slot that is a function in one branch and a plain value in the other. |
| `partial-attribute` | An expression that is only part of an attribute value. Throws `Invalid HTML position`. |
| `html-comment` | A literal HTML comment inside a template. Throws `Invalid HTML position`. |
| `raw-html` | An `innerHTML`, `outerHTML` or `insertAdjacentHTML` write with a non-literal value. |
| `dom-in-reactive` | A DOM type held in reactive state. Breaks the node's identity. |
| `classlist-on-queried-node` | A `classList` change on a node found by selector, which fights a bound `class`. |
| `colon-binding` | A `:name` binding, which writes an attribute literally called `:name`. |

## Waiving a finding

Put `// arrow-ok: reason` on the flagged line or the line above it.

```ts
// arrow-ok: the value is sanitized by the caller
el.innerHTML = clean;
```

## What the guard cannot see

It reads TypeScript SYNTAX only. It does not know types, so it cannot tell a
function reference from a value, or a reactive object from a plain one. It
is a floor, not a ceiling: the skills cover what it cannot see, and the
behaviour suite pins what the runtime actually does.

## Why TypeScript is resolved at runtime

The guard uses the REPO's own TypeScript, not its own, so that the parser
deciding what the source means is the same one the repo's build uses. The
lookup walks up from the file being scanned, which finds a hoisted
monorepo install at the workspace root and a single-package install in the
package's own `node_modules`.

## Developing the toolkit

```sh
pnpm install
pnpm check
```

`pnpm check` runs the guard against the toolkit's own source, the vitest
suites, and the Node test runner suite. The guard scanning itself is
deliberate: the code that ships the guard is known to be clean against it.

## The version pin

`@arrow-js/core` is pinned **1.0.6 exact**, which is the latest published
version.

The behaviour suite pins what 1.0.6 does, and the guard's rules rest on
those behaviours. If the version moves, the behaviour suite has to be
re-run and the skills and the reference updated in the same change, or the
toolkit describes a version that is no longer installed anywhere.

To check what the current version is:

```sh
npm view @arrow-js/core version
```

## Where the pieces came from

The guard and the behaviour pins were written for
`U of Digital/uofd-interactive-apps` and vendored from there. The template
footgun guards came from the Obsidian Arrow sandbox. The field notes were
written while building a `Popover` primitive. The 1.0.6 API reference was
recorded from the installed package's declarations, source and bundled
tests.

This toolkit generalises them: the Obsidian-specific half of the patterns
skill, the repo-specific audit sections of the rulebook, and the
project-local overlay skills are all left behind, and what remains is the
part that is true in any Arrow repo.

## Licence

MIT.
