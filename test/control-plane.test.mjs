import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from "node:fs";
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

/** Write a set of files — path -> body — creating parent directories. */
function writeTree(dir, tree) {
  for (const [rel, body] of Object.entries(tree)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body, "utf8");
  }
}

/**
 * A bare upstream repo standing in for the family repository, fed by a
 * work repo that can move the tag afterwards, the way a maintainer
 * force-moving a release would. The tag is annotated by default; a
 * lightweight one is just `git tag <tag>`.
 */
function upstreamFixture(tree, { tag = "v1.0.0", annotated = true } = {}) {
  const work = tempDir("arrow-upstream-");
  const bare = tempDir("arrow-upstream-bare-");
  const repository = join(bare, "upstream.git");
  const git = (...argv) => execFileSync("git", argv, { cwd: work, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  git("config", "commit.gpgsign", "false");
  writeTree(work, tree);
  git("add", "-A");
  git("commit", "-q", "-m", "the upstream content");
  if (annotated) git("tag", "-a", tag, "-m", tag);
  else git("tag", tag);
  execFileSync("git", ["clone", "--bare", "-q", work, repository], { encoding: "utf8" });
  return {
    repository,
    commit: git("rev-parse", "HEAD").trim(),
    /** Add upstream content and move the tag onto the new commit. */
    moveTag(extra) {
      writeTree(work, extra);
      git("add", "-A");
      git("commit", "-q", "-m", "a later release");
      if (annotated) git("tag", "-fa", tag, "-m", tag);
      else git("tag", "-f", tag);
      execFileSync("git", ["push", "-q", repository, `+refs/tags/${tag}:refs/tags/${tag}`], {
        cwd: work,
        encoding: "utf8",
      });
    },
  };
}

/**
 * A project whose vendored copy is an ORDINARY tracked tree: plain
 * files at vendor/<name> and no nested .git, the way the consumer repo
 * carries them. The provenance points at the fixture upstream.
 */
function ordinaryProject(name, tree, { tag = "v1.0.0", commit, repository, provenance } = {}) {
  const root = tempDir("arrow-control-");
  const path = join(root, "vendor", name);
  writeTree(path, tree);
  writeFileSync(
    join(path, ".arrow-vendor.json"),
    provenance === undefined
      ? `${JSON.stringify({ repo: name, tag, commit, repository }, null, 2)}\n`
      : typeof provenance === "string"
        ? provenance
        : `${JSON.stringify(provenance, null, 2)}\n`,
    "utf8",
  );
  return { root, path };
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

describe("the routing and StoryViewer entries", () => {
  after(() => {
    for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("accepts a config that names them and says what is not vendored", () => {
    const { root } = vendoredProject("arrow-router", { tag: "v1.0.0" });
    mkdirSync(join(root, ".arrow"), { recursive: true });
    writeFileSync(
      join(root, ".arrow", "kit.toml"),
      'repos = ["arrow-router", "arrow-storyviewer"]\n',
      "utf8",
    );
    const result = arrow(root, ["config"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /repos:\s+arrow-router, arrow-storyviewer/);
    assert.match(result.stdout, /named but NOT vendored: arrow-storyviewer/);
  });

  for (const name of ["arrow-router", "arrow-storyviewer"]) {
    it(`verifies a vendored ${name} copy against its recorded tag`, () => {
      const { root } = vendoredProject(name, { tag: "v1.0.0" });
      const result = arrow(root, ["vendor", "check"]);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /clean/);
    });
  }
});

describe("arrow vendor check for an ordinary tracked tree", () => {
  // The upstream is a local bare repo and the provenance points at it,
  // so the check's fetch path runs here with no network anywhere.
  const tree = {
    "file.txt": "content for v1.0.0\n",
    "src/nested.mjs": "export const nested = true;\n",
  };

  after(() => {
    for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("is clean when the copy matches the upstream tree at an annotated tag", () => {
    const upstream = upstreamFixture(tree, { tag: "v1.0.0", annotated: true });
    const { root, path } = ordinaryProject("arrow-guard", tree, {
      tag: "v1.0.0",
      commit: upstream.commit,
      repository: upstream.repository,
    });
    assert.ok(!existsSync(join(path, ".git")), "the fixture is an ordinary tree, not a nested clone");
    const result = arrow(root, ["vendor", "check"]);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /clean/);
  });

  it("is clean against a lightweight tag as well", () => {
    const upstream = upstreamFixture(tree, { tag: "v1.0.0", annotated: false });
    const { root } = ordinaryProject("arrow-guard", tree, {
      tag: "v1.0.0",
      commit: upstream.commit,
      repository: upstream.repository,
    });
    const result = arrow(root, ["vendor", "check"]);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /clean/);
  });

  it("refuses a copy whose file content changed", () => {
    const upstream = upstreamFixture(tree);
    const { root, path } = ordinaryProject("arrow-guard", tree, {
      tag: "v1.0.0",
      commit: upstream.commit,
      repository: upstream.repository,
    });
    writeFileSync(join(path, "file.txt"), "tampered\n", "utf8");
    const result = arrow(root, ["vendor", "check"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /changed file\(s\)/);
    assert.match(result.stderr, /file\.txt/);
  });

  it("refuses a copy with an extra file the tag does not have", () => {
    const upstream = upstreamFixture(tree);
    const { root, path } = ordinaryProject("arrow-guard", tree, {
      tag: "v1.0.0",
      commit: upstream.commit,
      repository: upstream.repository,
    });
    writeFileSync(join(path, "rogue.txt"), "not upstream\n", "utf8");
    const result = arrow(root, ["vendor", "check"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /extra file\(s\)/);
    assert.match(result.stderr, /rogue\.txt/);
  });

  it("refuses a copy missing a file the tag has", () => {
    const upstream = upstreamFixture(tree);
    const { root, path } = ordinaryProject("arrow-guard", tree, {
      tag: "v1.0.0",
      commit: upstream.commit,
      repository: upstream.repository,
    });
    rmSync(join(path, "src", "nested.mjs"));
    const result = arrow(root, ["vendor", "check"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /missing file\(s\)/);
    assert.match(result.stderr, /src\/nested\.mjs/);
  });

  it("refuses when the tag has moved to another commit", () => {
    const upstream = upstreamFixture(tree);
    const { root } = ordinaryProject("arrow-guard", tree, {
      tag: "v1.0.0",
      commit: upstream.commit,
      repository: upstream.repository,
    });
    upstream.moveTag({ "third.txt": "a third commit\n" });
    const result = arrow(root, ["vendor", "check"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /the tag v1\.0\.0 resolves to/);
    assert.match(result.stderr, /but the record says/);
  });

  it("refuses a provenance file that is malformed", () => {
    const upstream = upstreamFixture(tree);
    // Well-formed JSON, but the record does not say which repository it
    // came from, so there is nothing to verify the copy against.
    const { root } = ordinaryProject("arrow-guard", tree, {
      provenance: { repo: "arrow-guard", tag: "v1.0.0", commit: upstream.commit },
    });
    const result = arrow(root, ["vendor", "check"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /malformed/);
  });
});
