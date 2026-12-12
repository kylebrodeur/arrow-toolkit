import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const BIN = resolve(dirname(fileURLToPath(import.meta.url)), "..", "bin", "arrow.mjs");

const temps = [];

/** A scratch directory the suite cleans up. */
function tempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

/** Run the control plane in a project, without throwing on a verdict. */
function arrow(root, argv) {
  try {
    const stdout = execFileSync("node", [BIN, ...argv], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { status: 0, stdout, stderr: "" };
  } catch (error) {
    return {
      status: error.status ?? error.exitCode ?? -1,
      stdout: error.stdout ?? "",
      stderr: error.stderr ?? "",
    };
  }
}

/** A local git repo standing in for a pulled family repo. */
function gitFixture(dest, { tag = "v1.0.0", commitFile = "file.txt" } = {}) {
  mkdirSync(dest, { recursive: true });
  const git = (...argv) => execFileSync("git", argv, { cwd: dest, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  git("config", "commit.gpgsign", "false");
  writeFileSync(join(dest, commitFile), `content for ${tag}\n`, "utf8");
  git("add", "-A");
  git("commit", "-q", "-m", "the vendored content");
  git("tag", tag);
  return git("rev-parse", "HEAD").trim();
}

/**
 * A project with one vendored repo: a local git repo at vendor/<name>
 * plus its provenance record, the way `arrow pull` writes it.
 */
function vendoredProject(name, { tag = "v1.0.0", provenance, script } = {}) {
  const root = tempDir("arrow-control-");
  const path = join(root, "vendor", name);
  mkdirSync(join(root, "vendor"), { recursive: true });
  const commit = gitFixture(path, { tag });
  if (script) {
    for (const [file, body] of Object.entries(script)) {
      writeFileSync(join(path, file), body, "utf8");
    }
  }
  writeFileSync(
    join(path, ".arrow-vendor.json"),
    provenance === undefined
      ? `${JSON.stringify({ repo: name, tag, commit, repository: "https://example.com/fake" }, null, 2)}\n`
      : typeof provenance === "string"
        ? provenance
        : `${JSON.stringify(provenance, null, 2)}\n`,
    "utf8",
  );
  return { root, path, commit };
}

describe("the guard through the control plane", () => {
  let root;
  let vendorPath;
  let sentinel;

  before(() => {
    sentinel = join("src", "sentinel.mjs");
    ({ root, path: vendorPath } = vendoredProject("arrow-guard", {
      tag: "v1.0.0",
      script: {
        "probe.mjs": `import { argv, cwd } from "node:process";
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
let files = 0;
const walk = (target) => {
  const entries = readdirSync(target, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(target, entry.name);
    if (entry.isDirectory()) walk(full);
    else files += 1;
  }
};
for (const target of argv.slice(2)) walk(resolve(target));
console.log(JSON.stringify({ cwd: cwd(), files }));
`,
      },
    }));
    // The manifest the vendored repo ships, like arrow-guard's own.
    writeFileSync(
      join(vendorPath, "arrow-commands.toml"),
      '[commands]\nname = "guard"\nsummary = "Scan."\nkind = "node"\nargv = ["probe.mjs"]\n',
      "utf8",
    );
    // A real file in the CONSUMER tree, and none in the vendor copy.
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, sentinel), "// a consumer file\n", "utf8");
    mkdirSync(join(root, "stories"), { recursive: true });
    writeFileSync(join(root, "stories", "one.mjs"), "// a consumer story\n", "utf8");
  });

  after(() => {
    for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("finds the consumer's real files for paths the user names", () => {
    const result = arrow(root, ["arrow-guard", "guard", "src", "stories"]);
    assert.equal(result.status, 0);
    const probe = JSON.parse(result.stdout.trim().split("\n").pop());
    // macOS reports the tmpdir symlink target (/private/var/...), so both
    // sides go through realpath before comparing.
    assert.equal(realpathSync(probe.cwd), realpathSync(root), "the command runs from the consumer project root");
    assert.equal(probe.files, 2, "both consumer files are scanned");
  });

  it("walks the config's scan_paths when no path is named", () => {
    mkdirSync(join(root, ".arrow"), { recursive: true });
    writeFileSync(
      join(root, ".arrow", "kit.toml"),
      'scan_paths = ["src", "stories"]\n',
      "utf8",
    );
    const result = arrow(root, ["arrow-guard", "guard"]);
    assert.equal(result.status, 0);
    const probe = JSON.parse(result.stdout.trim().split("\n").pop());
    assert.equal(probe.files, 2);
  });

  it("lets explicit paths override the config", () => {
    const result = arrow(root, ["arrow-guard", "guard", "src"]);
    assert.equal(result.status, 0);
    const probe = JSON.parse(result.stdout.trim().split("\n").pop());
    assert.equal(probe.files, 1);
  });

  it("passes a finding's exit status through instead of a crash", () => {
    const { root: failing } = vendoredProject("arrow-guard", {
      tag: "v1.0.0",
      script: {
        "probe.mjs": `console.error("found one");
process.exit(1);
`,
      },
    });
    writeFileSync(
      join(failing, "vendor", "arrow-guard", "arrow-commands.toml"),
      '[commands]\nname = "guard"\nsummary = "Scan."\nkind = "node"\nargv = ["probe.mjs"]\n',
      "utf8",
    );
    const result = arrow(failing, ["arrow-guard", "guard", "src"]);
    assert.equal(result.status, 1);
  });
});

describe("arrow vendor check against the tag", () => {
  after(() => {
    for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("is clean when the tag, the record and the vendored copy agree", () => {
    const { root } = vendoredProject("arrow-guard", { tag: "v1.0.0" });
    const result = arrow(root, ["vendor", "check"]);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /clean/);
  });

  it("refuses a tag that resolves to a different commit than the record", () => {
    const { root, path } = vendoredProject("arrow-guard", { tag: "v1.0.0" });
    // Move the tag to another commit, the way a maintainer force-pushing
    // a tag would. Only the new file is committed: the provenance record
    // stays untracked so the checkout cannot remove it.
    writeFileSync(join(path, "second.txt"), "a second commit\n", "utf8");
    execFileSync("git", ["add", "--", "second.txt"], { cwd: path });
    execFileSync("git", ["commit", "-q", "-m", "second"], { cwd: path });
    execFileSync("git", ["tag", "-f", "v1.0.0"], { cwd: path });
    execFileSync("git", ["checkout", "-q", "HEAD~1"], { cwd: path });

    const result = arrow(root, ["vendor", "check"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /the tag v1\.0\.0 resolves to/);
    assert.match(result.stderr, /the vendored copy is at/);
  });

  it("refuses a provenance file whose tag does not exist", () => {
    // A fixed recorded commit, so the fixture does not depend on the
    // initialization order of its own return value.
    const { root } = vendoredProject("arrow-guard", {
      tag: "v1.0.0",
      provenance: {
        repo: "arrow-guard",
        tag: "v9.9.9",
        commit: "0123456789abcdef0123456789abcdef01234567",
        repository: "https://example.com/fake",
      },
    });
    const result = arrow(root, ["vendor", "check"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /the tag "v9\.9\.9" does not resolve to a commit/);
  });

  it("refuses a provenance file that is malformed, without a stack", () => {
    const { root } = vendoredProject("arrow-guard", { tag: "v1.0.0", provenance: "not json at all" });
    const result = arrow(root, ["vendor", "check"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /not readable JSON/);
  });

  it("refuses a provenance file missing its commit", () => {
    const { root } = vendoredProject("arrow-guard", {
      tag: "v1.0.0",
      provenance: { repo: "arrow-guard", tag: "v1.0.0" },
    });
    const result = arrow(root, ["vendor", "check"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /malformed/);
  });
});
