import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readConfig, ConfigError, CONFIG_KEYS } from "../src/config.mjs";
import { FAMILY_NAMES } from "../src/registry.mjs";

/** A project root with a config, in a temp directory. */
function project(configText) {
  const root = mkdtempSync(join(tmpdir(), "arrow-config-"));
  mkdirSync(join(root, ".arrow"), { recursive: true });
  if (configText !== null) {
    writeFileSync(join(root, ".arrow", "kit.toml"), configText, "utf8");
  }
  return root;
}

describe("the project config", () => {
  it("returns null when there is no config", () => {
    assert.equal(readConfig(project(null)), null);
  });

  it("reads the repos the project takes", () => {
    const config = readConfig(project('repos = ["arrow-guard", "arrow-skills"]\n'));
    assert.deepEqual(config.repos, ["arrow-guard", "arrow-skills"]);
  });

  it("accepts the routing and StoryViewer repos against the family", () => {
    const config = readConfig(project('repos = ["arrow-router", "arrow-storyviewer"]\n'), FAMILY_NAMES);
    assert.deepEqual(config.repos, ["arrow-router", "arrow-storyviewer"]);
  });

  it("reads a list written one item per line", () => {
    const config = readConfig(project('ci = [\n    "pnpm test",\n    "pnpm lint",\n]\n'));
    assert.deepEqual(config.ci, ["pnpm test", "pnpm lint"]);
  });

  it("reads the scan paths and the css prefix", () => {
    const config = readConfig(project('scan_paths = ["src"]\ncss_prefix = "app"\n'));
    assert.deepEqual(config.scan_paths, ["src"]);
    assert.equal(config.css_prefix, "app");
  });

  it("reads the hooks", () => {
    const config = readConfig(project('hooks = [\n    { tag = "scan.pre" },\n]\n'));
    assert.equal(config.hooks.length, 1);
    assert.equal(config.hooks[0].tag, "scan.pre");
  });

  it("refuses a sectioned key, because the loader would never see it", () => {
    assert.throws(
      () => readConfig(project('[guard]\nscan_paths = ["src"]\n')),
      /the keys are FLAT/,
    );
  });

  it("refuses an unknown key", () => {
    assert.throws(() => readConfig(project('nope = "x"\n')), /unknown key "nope"/);
  });

  it("refuses a list key that is not a list of strings", () => {
    assert.throws(() => readConfig(project('repos = "arrow-guard"\n')), /must be a list of strings/);
  });

  it("refuses a hook with no tag", () => {
    assert.throws(() => readConfig(project('hooks = [\n    { module = "x.py" },\n]\n')), /needs a "tag"/);
  });

  it("refuses a repo that is not in the family", () => {
    assert.throws(
      () => readConfig(project('repos = ["arrow-guard", "not-a-repo"]\n'), ["arrow-guard"]),
      /not in the family/,
    );
  });

  it("names the config in the error", () => {
    try {
      readConfig(project('nope = "x"\n'));
      assert.fail("it should have refused");
    } catch (error) {
      assert.ok(error instanceof ConfigError);
      assert.ok(error.configFile.endsWith("kit.toml"));
      assert.ok(error.message.includes("kit.toml"));
    }
  });

  it("names every key it accepts", () => {
    for (const key of ["repos", "scan_paths", "css_prefix", "story_variants", "ci", "hooks"]) {
      assert.ok(CONFIG_KEYS.includes(key), `${key} is not in the accepted keys`);
    }
  });
});
