#!/usr/bin/env node
/**
 * The Arrow guard CLI.
 *
 * Scans files for the Arrow 1.0.6 footguns and exits 1 when it finds one.
 *
 * It takes file paths and directory paths, walks the directories, and
 * scans every `.ts`, `.tsx`, `.js` and `.mjs` file it finds, skipping
 * dependencies and build output.
 *
 *   node guard/cli.mjs src stories
 *   node guard/cli.mjs src/components/Thing.ts
 *
 * With no arguments it scans `src`, which is the layout most Arrow repos
 * have. The paths are resolved against the CURRENT WORKING DIRECTORY, so
 * the guard can be run from the repo it was vendored into.
 *
 * A finding can be waived with `// arrow-ok: reason` on the flagged line
 * or the line above it.
 *
 * WHY IT IMPORTS THE BUILT GUARD, NOT THE SOURCE.
 *
 * The source is TypeScript, and Node refuses to strip types from a file
 * under `node_modules`. So the installed binary would fail on the first
 * line. The built file is JavaScript, so it runs wherever it is put.
 * `scripts/build-guard.mjs` builds it.
 */
import fs from "node:fs";
import path from "node:path";
import { scanArrowSource } from "./arrow-guard.mjs";

const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  ".git",
  ".codegraph",
  "public",
  ".next",
  "coverage",
]);

const EXTS = /\.(ts|tsx|js|mjs)$/;

function collectFiles(target, out = []) {
  if (!fs.existsSync(target)) return out;
  const stat = fs.statSync(target);
  if (stat.isFile()) {
    if (EXTS.test(target) && !target.endsWith(".d.ts")) out.push(target);
    return out;
  }
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(target, entry.name);
    if (entry.isDirectory()) collectFiles(full, out);
    else if (EXTS.test(entry.name) && !entry.name.endsWith(".d.ts")) out.push(full);
  }
  return out;
}

const args = process.argv.slice(2);
const targets = args.length > 0 ? args : ["src"];
const files = [];
for (const target of targets) collectFiles(path.resolve(target), files);

let totalFindings = 0;
const cwd = process.cwd();

for (const file of files) {
  const source = fs.readFileSync(file, "utf8");
  const findings = scanArrowSource(file, source);
  if (findings.length > 0) {
    const rel = path.relative(cwd, file);
    for (const finding of findings) {
      console.error(`${rel}:${finding.line} [${finding.rule}] ${finding.message}`);
      totalFindings++;
    }
  }
}

if (totalFindings > 0) {
  console.error(`\narrow-guard -- ${totalFindings} finding(s) across ${files.length} file(s).`);
  console.error("See the arrow-toolkit skill for what each rule means and how to fix it.");
  process.exit(1);
}

console.log(`arrow-guard -- clean (${files.length} file(s) scanned)`);
