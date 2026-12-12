import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseManifest, parseToml, ManifestError } from "../src/manifest.mjs";
import { FAMILY, FAMILY_NAMES, familyMember } from "../src/registry.mjs";

describe("the TOML reader", () => {
  it("reads a flat table", () => {
    const data = parseToml('[delegate]\nsummary = "a thing"\nargv = ["node", "x.js"]\n');
    assert.equal(data.delegate.summary, "a thing");
    assert.deepEqual(data.delegate.argv, ["node", "x.js"]);
  });

  it("reads a repeated table as a list", () => {
    const data = parseToml('[commands]\nname = "one"\n\n[commands]\nname = "two"\n');
    assert.equal(data.commands.length, 2);
    assert.equal(data.commands[0].name, "one");
    assert.equal(data.commands[1].name, "two");
  });

  it("reads a list value", () => {
    const data = parseToml('argv = ["a", "b"]\n');
    assert.deepEqual(data.argv, ["a", "b"]);
  });

  it("reads an integer", () => {
    const data = parseToml("timeout = 120\n");
    assert.equal(data.timeout, 120);
  });

  it("skips comments and blank lines", () => {
    const data = parseToml("# a comment\n\nname = \"x\"\n");
    assert.equal(data.name, "x");
  });

  it("reads a list written one item per line", () => {
    const data = parseToml('ci = [\n    "pnpm test",\n    "pnpm lint",\n]\n');
    assert.deepEqual(data.ci, ["pnpm test", "pnpm lint"]);
  });

  it("reads an inline table", () => {
    const data = parseToml('hook = { tag = "scan.pre", module = "overlays/hooks.py" }\n');
    assert.deepEqual(data.hook, { tag: "scan.pre", module: "overlays/hooks.py" });
  });

  it("reads a list of inline tables", () => {
    const data = parseToml('hooks = [\n    { tag = "a" },\n    { tag = "b" },\n]\n');
    assert.equal(data.hooks.length, 2);
    assert.equal(data.hooks[1].tag, "b");
  });

  it("does not split a list on a comma inside a string", () => {
    const data = parseToml('names = ["a, b", "c"]\n');
    assert.deepEqual(data.names, ["a, b", "c"]);
  });

  it("does not split a list on a comma inside a nested list", () => {
    const data = parseToml("rows = [[1, 2], [3, 4]]\n");
    assert.deepEqual(data.rows, [[1, 2], [3, 4]]);
  });

  it("reads a boolean", () => {
    const data = parseToml("on = true\noff = false\n");
    assert.equal(data.on, true);
    assert.equal(data.off, false);
  });

  it("refuses a line it cannot read", () => {
    assert.throws(() => parseToml("this is not toml\n"), /cannot read the line/);
  });

  it("refuses an unclosed list", () => {
    assert.throws(() => parseToml('ci = [\n    "pnpm test",\n'), /unclosed list/);
  });

  it("reads a list whose closing bracket is on its own line", () => {
    const data = parseToml('ci = [\n    "pnpm test",\n]\n');
    assert.deepEqual(data.ci, ["pnpm test"]);
  });

  it("keeps the flat contract: a config's keys stay top-level values", () => {
    const data = parseToml('scan_paths = ["src", "stories"]\nrepo = "kb-linktree"\n');
    assert.deepEqual(data.scan_paths, ["src", "stories"]);
    assert.equal(data.repo, "kb-linktree");
    assert.equal(typeof data.scan_paths, "object"); // a list, not a table
  });
});

describe("the manifest reader", () => {
  it("reads one command", () => {
    const manifest = parseManifest(
      "test.toml",
      '[commands]\nname = "guard"\nsummary = "Scan."\nkind = "node"\nargv = ["guard/cli.mjs"]\n',
    );
    assert.equal(manifest.commands.length, 1);
    assert.equal(manifest.commands[0].name, "guard");
    assert.equal(manifest.commands[0].kind, "node");
  });

  it("reads several commands", () => {
    const manifest = parseManifest(
      "test.toml",
      '[commands]\nname = "one"\nsummary = "a"\nkind = "node"\nargv = ["a.js"]\n\n[commands]\nname = "two"\nsummary = "b"\nkind = "node"\nargv = ["b.js"]\n',
    );
    assert.equal(manifest.commands.length, 2);
  });

  it("reads a delegation", () => {
    const manifest = parseManifest(
      "test.toml",
      '[delegate]\nsummary = "Its own CLI."\nargv = ["node", "bin/thing.js"]\n',
    );
    assert.equal(manifest.commands.length, 0);
    assert.equal(manifest.delegate.argv[0], "node");
  });

  it("refuses both shapes at once", () => {
    assert.throws(
      () =>
        parseManifest(
          "test.toml",
          '[commands]\nname = "a"\nsummary = "a"\nkind = "node"\nargv = ["a.js"]\n\n[delegate]\nsummary = "b"\nargv = ["b.js"]\n',
        ),
      /EITHER \[commands\] OR \[delegate\]/,
    );
  });

  it("refuses neither shape", () => {
    assert.throws(() => parseManifest("test.toml", "name = \"x\"\n"), /missing \[commands\]/);
  });

  it("refuses an unknown kind and names the supported ones", () => {
    assert.throws(
      () =>
        parseManifest(
          "test.toml",
          '[commands]\nname = "a"\nsummary = "a"\nkind = "ruby"\nargv = ["a.rb"]\n',
        ),
      /unknown kind "ruby"/,
    );
  });

  it("refuses a kind that needs an argv without one", () => {
    assert.throws(
      () =>
        parseManifest("test.toml", '[commands]\nname = "a"\nsummary = "a"\nkind = "node"\n'),
      /requires a non-empty argv/,
    );
  });

  it("refuses a command with no name", () => {
    assert.throws(
      () => parseManifest("test.toml", '[commands]\nsummary = "a"\nkind = "node"\nargv = ["a.js"]\n'),
      /missing a non-empty name/,
    );
  });

  it("refuses a command with no summary", () => {
    assert.throws(
      () => parseManifest("test.toml", '[commands]\nname = "a"\nkind = "node"\nargv = ["a.js"]\n'),
      /missing a non-empty summary/,
    );
  });

  it("refuses a non-integer timeout", () => {
    assert.throws(
      () =>
        parseManifest(
          "test.toml",
          '[commands]\nname = "a"\nsummary = "a"\nkind = "node"\nargv = ["a.js"]\ntimeout = "soon"\n',
        ),
      /timeout must be an integer/,
    );
  });

  it("names the manifest in the error", () => {
    try {
      parseManifest("/some/path/test.toml", "name = \"x\"\n");
      assert.fail("it should have refused");
    } catch (error) {
      assert.ok(error instanceof ManifestError);
      assert.equal(error.manifestFile, "/some/path/test.toml");
      assert.ok(error.message.includes("/some/path/test.toml"));
    }
  });
});

describe("the registry", () => {
  it("names every family repo once", () => {
    assert.equal(new Set(FAMILY_NAMES).size, FAMILY_NAMES.length);
  });

  it("orders the family the way the commands appear", () => {
    assert.deepEqual(FAMILY_NAMES, [
      "arrow-guard",
      "arrow-skills",
      "arrow-components",
      "arrow-tooling",
      "arrow-router",
      "arrow-storyviewer",
      "shopfront-ui",
    ]);
  });

  it("finds a member by name", () => {
    assert.equal(familyMember("arrow-guard").name, "arrow-guard");
    assert.equal(familyMember("arrow-router").name, "arrow-router");
    assert.equal(familyMember("arrow-storyviewer").name, "arrow-storyviewer");
  });

  it("returns null for a name that is not in the family", () => {
    assert.equal(familyMember("nope"), null);
    assert.equal(familyMember("shopfront-ops"), null);
    assert.equal(familyMember("shopfront-libs"), null);
  });

  it("gives every member a summary and a repository", () => {
    for (const repo of FAMILY) {
      assert.ok(repo.summary.length > 0, `${repo.name} has no summary`);
      assert.ok(repo.repository.startsWith("https://github.com/"), `${repo.name} has no repository`);
      assert.equal(repo.kind, "source", `${repo.name} is not a source repo`);
    }
  });
});
