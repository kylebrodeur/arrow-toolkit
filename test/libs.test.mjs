import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { check, sync, bodyAfterHeader, sharedLibsRoot, MODULES, TARGETS } from "../src/libs.mjs";
import { FAMILY_NAMES } from "../src/registry.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BIN = join(ROOT, "bin", "arrow.mjs");

/** A scratch tree: a fake system repo with a canonical `libs/`. */
function makeTree() {
  const root = mkdtempSync(join(tmpdir(), "arrow-libs-"));
  const canonical = join(root, "system", "libs");
  mkdirSync(canonical, { recursive: true });
  writeFileSync(join(canonical, "hooks.py"), "def hook():\n    return 1\n", "utf8");
  writeFileSync(join(canonical, "test_hooks.py"), "def test_hook():\n    assert True\n", "utf8");
  return { root, system: join(root, "system") };
}

const trees = [];
function tree() {
  const made = makeTree();
  trees.push(made.root);
  return made;
}

afterEach(() => {
  while (trees.length > 0) rmSync(trees.pop(), { recursive: true, force: true });
});

/** The CLI in a scratch tree, with the env overrides pointed at it. */
function runCli(system, root, cliArgs) {
  return execFileSync("node", [BIN, ...cliArgs], {
    env: { ...process.env, ARROW_SHARED_LIBS: system, ARROW_FAMILY_ROOT: root },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

describe("the shared library seam", () => {
  it("finds the canonical library through the env override", () => {
    const { system } = tree();
    const previous = process.env.ARROW_SHARED_LIBS;
    process.env.ARROW_SHARED_LIBS = system;
    try {
      assert.equal(sharedLibsRoot(), system);
    } finally {
      if (previous === undefined) delete process.env.ARROW_SHARED_LIBS;
      else process.env.ARROW_SHARED_LIBS = previous;
    }
  });

  it("takes the body after the header, and takes a headerless copy whole", () => {
    assert.equal(bodyAfterHeader("# Vendored from x\n# fixes there, not here.\nbody\n"), "body\n");
    assert.equal(bodyAfterHeader("body\n"), "body\n");
  });

  it("targets the family and the control plane's own tree", () => {
    assert.deepEqual([...TARGETS], [...FAMILY_NAMES, "arrow-toolkit"]);
  });
});

describe("the parity gate", () => {
  it("syncs a copy with a provenance header and passes a clean tree", () => {
    const { root, system } = tree();
    const results = sync({ reposRoot: root, libsRoot: system });
    assert.equal(results.length, MODULES.length * TARGETS.length);
    const copy = readFileSync(join(root, "arrow-guard", "libs", "hooks.py"), "utf8");
    assert.match(copy, /^# Vendored from the shared library \(libs\/hooks\.py\)/);
    assert.match(copy, /md5 [0-9a-f]{32}\./);
    assert.equal(bodyAfterHeader(copy), "def hook():\n    return 1\n");
    for (const record of check({ reposRoot: root, libsRoot: system })) assert.equal(record.state, "OK");
    assert.equal(check({ reposRoot: root, libsRoot: system, repo: "arrow-guard" }).length, MODULES.length);
  });

  it("fails a hand-edited copy and names the file", () => {
    const { root, system } = tree();
    sync({ reposRoot: root, libsRoot: system });
    const target = join(root, "arrow-guard", "libs", "hooks.py");
    writeFileSync(target, "# edited by hand\ndef hook():\n    return 2\n", "utf8");
    const bad = check({ reposRoot: root, libsRoot: system }).filter((record) => record.state !== "OK");
    assert.equal(bad.length, 1);
    assert.equal(bad[0].state, "DRIFT");
    assert.equal(bad[0].path, target);
  });

  it("fails a missing copy and names the file", () => {
    const { root, system } = tree();
    sync({ reposRoot: root, libsRoot: system });
    const target = join(root, "arrow-skills", "libs", "test_hooks.py");
    rmSync(target);
    const bad = check({ reposRoot: root, libsRoot: system }).filter((record) => record.state !== "OK");
    assert.equal(bad.length, 1);
    assert.equal(bad[0].state, "MISSING");
    assert.equal(bad[0].path, target);
    // A missing copy is reported, never created.
    assert.equal(existsSync(target), false);
  });

  it("restores parity with a fresh sync", () => {
    const { root, system } = tree();
    sync({ reposRoot: root, libsRoot: system });
    const target = join(root, "arrow-components", "libs", "hooks.py");
    writeFileSync(target, "# edited by hand\ndef hook():\n    return 2\n", "utf8");
    sync({ reposRoot: root, libsRoot: system, repo: "arrow-components" });
    assert.equal(bodyAfterHeader(readFileSync(target, "utf8")), "def hook():\n    return 1\n");
    for (const record of check({ reposRoot: root, libsRoot: system })) assert.equal(record.state, "OK");
  });
});

describe("the CLI", () => {
  it("syncs one repo with --repo and prints what it did", () => {
    const { root, system } = tree();
    const out = runCli(system, root, ["libs", "sync", "--repo", "arrow-guard"]);
    assert.match(out, /hooks\.py:arrow-guard\s+SYNCED/);
    assert.match(out, /arrow libs sync -- arrow-guard/);
    assert.match(readFileSync(join(root, "arrow-guard", "libs", "hooks.py"), "utf8"), /^# Vendored from/);
    assert.equal(existsSync(join(root, "arrow-skills", "libs", "hooks.py")), false);
  });

  it("exits 0 on a clean tree", () => {
    const { root, system } = tree();
    runCli(system, root, ["libs", "sync"]);
    assert.equal(runCli(system, root, ["libs", "check"]).includes("arrow libs check -- clean"), true);
  });

  it("exits 1 on a hand edit and on a missing copy, naming the file", () => {
    const { root, system } = tree();
    runCli(system, root, ["libs", "sync"]);
    writeFileSync(join(root, "arrow-guard", "libs", "hooks.py"), "# edited by hand\n", "utf8");
    rmSync(join(root, "arrow-skills", "libs", "test_hooks.py"));
    try {
      runCli(system, root, ["libs", "check"]);
      assert.fail("libs check must exit 1 on drift");
    } catch (error) {
      assert.equal(error.status, 1);
      const message = `${error.stdout}${error.stderr}`;
      assert.match(message, /arrow-guard[\\/]libs[\\/]hooks\.py: the body differs/);
      assert.match(message, /arrow-skills[\\/]libs[\\/]test_hooks\.py: no vendored copy/);
    }
  });
});
