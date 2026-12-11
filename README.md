# arrow-toolkit

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

The Arrow.js control plane: one command that knows the whole family.

```sh
npm install -g arrow-toolkit
```

## The commands

```sh
arrow catalog                  what the family is
arrow doctor                   which repos are present and what they declare
arrow pull <repo> --tag <t>    vendor a tag-pinned copy into a project
arrow vendor check             refuse a drifted vendor tree
arrow libs sync                vendor the shared library into every repo
arrow libs check               refuse a drifted shared-library copy
arrow setup <repo> <tag>       write the project record
arrow <repo> <command...>      run one of the family's own commands
```

## The family

| Repo | What it is |
|---|---|
| `arrow-guard` | The scanner: the footguns that pass `tsc` and fail at render. |
| `arrow-skills` | The conventions: the rulebook, the API reference, the practices. |
| `arrow-components` | The copy-ready pieces: the component contract, the host helpers, the stories. |
| `arrow-tooling` | The design IR, the adapters, and the generators. |

## The boundary

**A vendored copy is never edited.** Customisation goes in
`overlays/<repo>/`.

**The upgrade unit is the upstream release tag.** `arrow pull <repo> --tag
<t>` vendors a pinned copy.

**Drift is refused on every consume.** `arrow vendor check` fails when the
vendored copy is not at the commit the record names, or when it has local
changes. The provenance file the control plane writes is the one managed
exception.

**Nothing links to this machine.** A project carries its own vendored
copies and never reaches back to a path on the author's machine.

## The layout it creates

```
<project>/
  .arrow/project.json         which repos the project uses, at which tags
  vendor/arrow-guard/         code, read-only, pinned to a tag
  overlays/arrow-guard/       the project's decisions
```

## Mounting a family repo's own commands

Each repo ships a manifest declaring what it offers, and the control plane
mounts one command group per repo:

```toml
[commands]
name = "guard"
summary = "Scan for the Arrow footguns that pass tsc and fail at render."
kind = "node"
argv = ["guard/cli.mjs"]
```

A repo whose own CLI owns its whole surface declares a `[delegate]` instead,
and the arguments go to it verbatim.

**Adding a command is a repo-side edit.** The control plane never grows a
wrapper per repo.

## The checks

```sh
pnpm test
```

## Licence

MIT.
