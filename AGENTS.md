# AGENTS.md - Arrow Toolkit

This repo is the Arrow.js (`@arrow-js/core` 1.0.6) guard, the behaviour
pins, and the conventions skills. It is a TOOLKIT, not a product: nothing
here belongs in a host repo except by being vendored or installed.

## What belongs here

| Path | Rule |
|---|---|
| `guard/` | The scanner and its runner. It must stay free of any dependency beyond TypeScript, and it must resolve TypeScript from the repo being scanned. |
| `test/` | A case per guard rule, plus the runtime behaviour pins. A rule with no test is a rule that silently stopped working. |
| `skills/` | The conventions. Each skill is a directory with a `SKILL.md` and frontmatter. |
| `scripts/` | The installer. |
| `docs/` | Reference material that is too long for a skill. |

## What does NOT belong here

- **Product behaviour.** No host repo's copy, no product's components, no
  product's tokens.
- **A project's own Arrow overlay.** A repo that needs a project-specific
  Arrow rule writes that rule in its own skill directory, not here. This
  repo carries the UNIVERSAL rules; the project carries the specifics.
- **A second copy of the guard.** If a repo already vendors the guard, that
  copy is a vendored copy and points back here.

## The rules for changing the guard

1. **A new rule needs a test.** The guard test file has one case per rule.
   A rule with no case is a rule that will be broken by the next refactor
   and nobody will notice.
2. **A rule change needs the behaviour suite re-run.** The behaviour suite
   pins what Arrow 1.0.6 actually does. If a rule change contradicts the
   behaviour, one of them is wrong.
3. **The guard scans itself.** `pnpm check` runs it over this repo's own
   source. A finding here is a finding in the toolkit.
4. **Do not widen the guard's scope.** It is a static SYNTAX scanner. It
   does not do type analysis, it does not know what is reactive, and it
   does not try.

## The rules for changing the skills

1. **A rule that is not verified does not go in.** The Arrow skills carry
   the label `Verified` or `Hypothesis`. A behaviour that was observed but
   not confirmed against the pinned source is a HYPOTHESIS, and it says so.
2. **No repo names.** The skills ship to repos that have never heard of the
   repos the rules were learned in. A path like
   `templates/admin/src/views/shared.ts` is noise in a general toolkit.
3. **Every footgun gets the wrong example AND the right one.** A rule
   without a working example is a rule nobody can apply.

## The rules for changing the installer

1. **It must not change the host repo's pipeline.** It adds a script and a
   directory. It does not edit `check`, does not touch CI, does not add a
   pre-commit hook. That is the host repo's decision.
2. **It must be reversible.** It writes to `tools/arrow-guard/` and
   `.omp/skills/`, and it records what it did in `UPSTREAM.md`.
3. **`--dry-run` must change nothing.** A dry run that writes is a bug.

## The version pin

`@arrow-js/core` is pinned **1.0.6 exact**. The behaviour suite pins what
that version does. If the version moves, re-run the behaviour suite and
update the skills and the reference in the same change, or the toolkit
describes a version that is no longer installed anywhere.

## The checks

```sh
pnpm check
```

That is: the guard over this repo's source, the vitest suites, and the
Node test runner suite. All three must be green before a commit lands.
