# AGENTS.md - arrow-toolkit

This repo is the Arrow.js control plane: the one command that knows the
whole family.

## What belongs here

| Path | Rule |
|---|---|
| `bin/arrow.mjs` | The command. The family commands, the vendor flow, the drift check. |
| `src/registry.mjs` | The family list. The ONE place that names the repos. |
| `src/manifest.mjs` | The manifest reader and the TOML reader. |
| `src/config.mjs` | The project's config reader. The keys are flat, and a section is refused. |
| `src/libs.mjs` | The shared-library seam. Vendors the modules and parity-checks the copies. |
| `libs/` | The vendored shared-library copy. Managed by `arrow libs sync`; never edited. |
| `test/` | The tests. |

## What does NOT belong here

- **The guard's code.** The scanner lives in its own repo, and this one
  depends on it at a tag.
- **The conventions.** The skills repo teaches them.
- **The copy-ready pieces.** The components repo ships them.
- **A per-repo wrapper.** The control plane mounts what a repo declares.
  A command the control plane special-cases for one repo is a command the
  repo should declare.

## The rules for changing this repo

1. **The registry is the one place that names the family.** The family
   order is stated once, and the commands appear in it.
2. **A malformed manifest is refused, never skipped.** A manifest that
   does not parse fails with a message naming the file and the problem.
3. **The vendor boundary is the point.** A vendored copy is never edited,
   the upgrade unit is the tag, and drift is refused on every consume.
4. **The shared-library copy is managed.** `libs/` is written verbatim by
   `arrow libs sync` and its body must byte-match the canonical source;
   `arrow libs check` refuses a hand-edited, stale, or missing copy.
5. **Nothing links to this machine.** A project carries its own copies.
6. **The TOML reader is small on purpose.** The manifests are flat. A
   reader that silently accepts malformed input is worse than one that
   refuses it.
7. **The config's keys are flat.** A key under a section is a key the
   loader never sees, so a config with a table in it is refused. A
   config that is silently half-read is a config that looks like it
   works.
8. **The config decides, and the family never changes because of it.** A
   project that wants a different rule writes it in its own overlay. The
   control plane does not grow a knob for one project.

## The checks

```sh
pnpm test
```

## The prose rules

No em dashes and no en dashes. No personal identifiers, no product names,
no paths from a specific project.
