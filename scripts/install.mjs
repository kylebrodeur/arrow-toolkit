#!/usr/bin/env node
/**
 * Install the Arrow toolkit into a repo.
 *
 * It copies the guard in, adds the check script, adds the skills, and
 * writes the provenance file so the vendored copy says where it came
 * from and when.
 *
 * WHAT IT DOES, AND WHAT IT DOES NOT.
 *
 * It does NOT change the repo's behaviour on its own. It adds a script and
 * a directory. Wiring that script into the repo's CI, or into its
 * pre-commit hook, is a decision about that repo's pipeline, and the
 * installer says what it did so a human can review it.
 *
 * USAGE:
 *   node scripts/install.mjs <repo-path> [--skills <dest>] [--no-scripts]
 *
 * OPTIONS:
 *   --skills <dest>   where to install the skills.
 *                      Default: <repo>/.omp/skills
 *   --no-scripts      do not touch package.json
 *   --dry-run         print what would happen and change nothing
 */

import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const toolkitRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const guardSource = resolve(toolkitRoot, "guard");
const skillsSource = resolve(toolkitRoot, "skills");

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const noScripts = args.includes("--no-scripts");
const repoArg = args.find((arg) => !arg.startsWith("--"));
const skillsFlag = args.indexOf("--skills");

if (!repoArg) {
  process.stderr.write(
    "Usage: node scripts/install.mjs <repo-path> [--skills <dest>] [--no-scripts] [--dry-run]\n"
  );
  process.exit(2);
}

const repo = resolve(repoArg);
if (!existsSync(resolve(repo, "package.json"))) {
  process.stderr.write(`${repo} has no package.json. Point it at a repo root.\n`);
  process.exit(2);
}

const skillsDest = resolve(
  repo,
  skillsFlag >= 0 && args[skillsFlag + 1] ? args[skillsFlag + 1] : ".omp/skills"
);

const guardDest = resolve(repo, "tools/arrow-guard");
const provenanceDest = resolve(guardDest, "UPSTREAM.md");

/** What the installer did, so it can print it and write it into the provenance. */
const actions = [];

async function copyDir(from, to) {
  await mkdir(to, { recursive: true });
  for (const entry of await (await import("node:fs/promises")).readdir(from, { withFileTypes: true })) {
    const source = resolve(from, entry.name);
    const target = resolve(to, entry.name);
    if (entry.isDirectory()) await copyDir(source, target);
    else await cp(source, target);
  }
}

/** Add or replace a script in package.json, keeping the file's formatting. */
async function setScript(name, command) {
  const packagePath = resolve(repo, "package.json");
  const raw = await readFile(packagePath, "utf8");
  const parsed = JSON.parse(raw);
  parsed.scripts ??= {};

  if (parsed.scripts[name] === command) {
    actions.push(`package.json: the "${name}" script was already correct`);
    return;
  }

  const previous = parsed.scripts[name];
  parsed.scripts[name] = command;

  // Preserve the file's indentation and trailing newline.
  const indent = raw.match(/^(\s+)/m)?.[1] ?? "  ";
  const trailing = raw.endsWith("\n") ? "\n" : "";
  await writeFile(packagePath, `${JSON.stringify(parsed, null, indent)}${trailing}`);

  actions.push(
    previous
      ? `package.json: replaced the "${name}" script (was: ${previous})`
      : `package.json: added the "${name}" script`
  );
}

if (!dryRun) {
  await copyDir(guardSource, guardDest);
  actions.push(`copied the guard into ${relative(repo, guardDest)}/`);
}

// The skills. Each skill is a directory with a SKILL.md, which is the
// shape every agent harness in this workspace reads.
const skillNames = ["arrow-js", "arrow-js-runtime", "arrow-js-api"];
for (const skill of skillNames) {
  const from = resolve(skillsSource, skill);
  const to = resolve(skillsDest, skill);
  if (!dryRun) {
    await mkdir(to, { recursive: true });
    await cp(resolve(from, "SKILL.md"), resolve(to, "SKILL.md"));
  }
  actions.push(`installed the "${skill}" skill into ${relative(repo, to)}/`);
}

if (!noScripts) {
  const command = "node tools/arrow-guard/cli.mjs src stories";
  if (dryRun) {
    actions.push(`package.json: would set the "check:arrow" script to: ${command}`);
  } else {
    await setScript("check:arrow", command);
  }
}

// The provenance file, so the vendored copy says where it came from.
const provenance = `# Vendored from the arrow-toolkit

- **Upstream:** https://github.com/kylebrodeur/arrow-toolkit
- **Vendored from:** \`__Tools/arrow-toolkit/guard/\`
- **Vendored on:** ${new Date().toISOString().slice(0, 10)}

## What this is

A static scanner for the Arrow 1.0.6 footguns. It reads the TypeScript
syntax of the file and reports the patterns that pass \`tsc\` and fail only
when the component renders.

## The rules

| Rule | What it catches |
|---|---|
| \`nested-binding-in-list\` | A function binding inside a list row of a function binding. Throws \`expressionPool[effect] is not a function\` at runtime. |
| \`unkeyed-stateful-row\` | A row with an event handler or form state that has no key. |
| \`mixed-slot-kind\` | A slot that is a function in one branch and a plain value in the other. |
| \`partial-attribute\` | An expression that is only part of an attribute value. Throws \`Invalid HTML position\`. |
| \`html-comment\` | A literal HTML comment inside a template. Throws \`Invalid HTML position\`. |
| \`raw-html\` | An \`innerHTML\`, \`outerHTML\` or \`insertAdjacentHTML\` write with a non-literal value. |
| \`dom-in-reactive\` | A DOM type held in reactive state. Breaks the node's identity. |
| \`classlist-on-queried-node\` | A \`classList\` change on a node found by selector, which fights a bound \`class\`. |
| \`colon-binding\` | A \`:name\` binding, which writes an attribute literally called \`:name\`. |

## Waiving a finding

Put \`// arrow-ok: reason\` on the flagged line or the line above it.

\`\`\`ts
// arrow-ok: the value is sanitized by the caller
el.innerHTML = clean;
\`\`\`

## Running it

\`\`\`sh
node tools/arrow-guard/cli.mjs src stories
\`\`\`

Exit code 1 when there is a finding, so it works as a gate.

## Updating it

Re-vendor from the toolkit and re-run the guard. The guard resolves
TypeScript from the repo being scanned, so the version that decides what
the source means is the repo's own.
`;

if (!dryRun) {
  await writeFile(provenanceDest, provenance);
  actions.push(`wrote ${relative(repo, provenanceDest)}`);
}

process.stdout.write(`arrow-toolkit install ${dryRun ? "(dry run) " : ""}-> ${repo}\n`);
for (const action of actions) {
  process.stdout.write(`  ${action}\n`);
}
process.stdout.write(
  `\nNext: wire the "check:arrow" script into this repo's check pipeline and CI.\n` +
    `The guard only fails when it is actually run.\n`
);
