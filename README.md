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
arrow config                   what the project's config says it takes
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
| `arrow-router` | The routing and the navigation lifecycle. |
| `arrow-storyviewer` | Story discovery, canonical routes, responsive canvas, consumer chrome, and lifecycle. |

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
  .arrow/kit.toml             the project's config: what it uses and how
  vendor/arrow-guard/         code, read-only, pinned to a tag
  overlays/arrow-guard/       the project's decisions
```

## The project's config

One TOML file at `.arrow/kit.toml`, and it decides everything: which
family repos the project takes, which paths the scanner walks, which CSS
prefix it uses, which story variants it wants, and which CI commands are
the real ones.

```toml
owner = "your-github-handle"
repo = "your-repo-name"
repos = ["arrow-guard", "arrow-components"]
scan_paths = ["src", "stories"]
css_prefix = "app"
ci = [
    "pnpm typecheck",
    "pnpm check:guard",
    "pnpm test",
]
```

**The keys are FLAT.** A key under a section is a key the loader never
sees, so a config with a table in it is refused rather than silently
half-read.

**The config decides, and the family never changes because of it.** A
project that wants a different guard rule writes it in its own overlay.
The public repos do not grow a knob for one project.

`arrow config` reads it and says what it says, and names the repos the
config claims that the project has not vendored.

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
