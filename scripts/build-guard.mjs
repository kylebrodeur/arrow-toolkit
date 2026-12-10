#!/usr/bin/env node
/**
 * Builds the guard into JavaScript.
 *
 * WHY THE GUARD IS BUILT.
 *
 * The guard was TypeScript, and that broke the install path. Node can
 * strip types from a `.ts` file it loads directly, but it REFUSES to
 * strip types from a file under `node_modules`:
 *
 *     ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING
 *
 * So a consumer who installed the toolkit from npm got a `arrow-guard`
 * binary that failed on the first line. The vendored path worked,
 * because the vendored copy is not under node_modules, which is exactly
 * the kind of difference that should not decide whether a tool works.
 *
 * The fix is to ship the guard as JavaScript. It has no runtime
 * dependency beyond TypeScript, which it resolves from the repo being
 * scanned, so there is nothing to bundle and nothing to strip.
 *
 * The build runs `tsc` over the guard and writes the result next to it,
 * with the source map so a stack trace still points at the TypeScript.
 */

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = resolve(root, "guard/arrow-guard.ts");
const output = resolve(root, "guard/arrow-guard.mjs");
const types = resolve(root, "guard/arrow-guard.d.ts");

if (!existsSync(source)) {
  process.stderr.write(`no guard source at ${source}\n`);
  process.exit(2);
}

// The build directory. It is cleaned first, because a stale file in it
// would be compiled into the output.
//
// The AWAIT matters: an unawaited remove races the compiler, and the
// compiler's output disappears under it.
const buildDir = resolve(root, ".guard-build");
await rm(buildDir, { recursive: true, force: true });

// The TypeScript compiler. The toolkit has it as a dev dependency, so
// it is here.
const tsc = resolve(root, "node_modules/typescript/bin/tsc");

execFileSync(
  process.execPath,
  [
    tsc,
    // The outDir comes BEFORE the project, because a --project build
    // ignores the flags that come after it.
    "--outDir",
    buildDir,
    "--project",
    resolve(root, "tsconfig.json"),
  ],
  { stdio: ["ignore", "pipe", "pipe"] }
);

const built = resolve(buildDir, "arrow-guard.js");
const builtTypes = resolve(buildDir, "arrow-guard.d.ts");
const builtMap = resolve(buildDir, "arrow-guard.js.map");

for (const file of [built, builtTypes, builtMap]) {
  if (!existsSync(file)) {
    process.stderr.write(`the build did not produce ${file}\n`);
    process.exit(1);
  }
}

let code = await readFile(built, "utf8");

// The output is an ES module, and the CLI imports it by name. The
// relative import of the source map is rewritten so the map is found
// next to the built file.
code = code.replace(
  /\/\/# sourceMappingURL=.*$/m,
  `//# sourceMappingURL=arrow-guard.mjs.map`
);

// The build stamps the date, so the file changes when the source does.
await writeFile(output, code);
await writeFile(
  resolve(root, "guard/arrow-guard.mjs.map"),
  await readFile(builtMap, "utf8")
);
await writeFile(types, await readFile(builtTypes, "utf8"));

await rm(buildDir, { recursive: true, force: true });

process.stdout.write(`built ${output}\n`);
