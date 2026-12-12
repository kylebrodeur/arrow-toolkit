#!/usr/bin/env node
/**
 * The Arrow control plane.
 *
 * One command that knows the whole family: it lists what the family
 * offers, it pulls a repo into a project at a tag, and it says what it
 * did.
 *
 * THE COMMANDS.
 *
 *   arrow catalog                    what the family is
 *   arrow doctor                     which repos are present and what they declare
 *   arrow pull <repo> --tag <t>      vendor a tag-pinned copy into a project
 *   arrow vendor check               refuse a drifted vendor tree
 *   arrow libs sync                  vendor the shared library into every family repo
 *   arrow libs check                 refuse a drifted shared-library copy
 *   arrow setup                      write the project record
 *   arrow <repo> <command...>        run one of the family's own commands
 *
 * THE BOUNDARY.
 *
 * A vendored copy is NEVER edited. Customisation goes in
 * `overlays/<repo>/`. The upgrade unit is the upstream release TAG. Drift
 * is refused on every consume. An override is explicit and recorded, and
 * it is never the default.
 *
 * A project carries its own vendored copies and never reaches back to a
 * path on the author's machine.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  readdirSync,
  writeFileSync,
  mkdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseManifest, ManifestError } from "../src/manifest.mjs";
import { readConfig, ConfigError } from "../src/config.mjs";
import { catalog, familyMember, FAMILY_NAMES } from "../src/registry.mjs";
import { check as libsCheck, sync as libsSync } from "../src/libs.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The manifest file a family repo ships. */
const MANIFEST_NAME = "arrow-commands.toml";

/** The project's record: which repos it uses, at which tags. */
const PROJECT_RECORD = ".arrow/project.json";

/** The project's config: what it uses and how. */
const PROJECT_CONFIG = ".arrow/kit.toml";

/** Where the vendored copies live in a project. */
const VENDOR_DIR = "vendor";

/** Where the project's own decisions live. */
const OVERLAY_DIR = "overlays";

const args = process.argv.slice(2);

/** The flags that take a value. */
const VALUE_FLAGS = new Set(["--project", "--tag", "--repo"]);

/**
 * The positional arguments, with the flags and their values taken out.
 *
 * A positional index is not `args[2]`: a flag with a value shifts every
 * argument after it, so `arrow setup --project /p arrow-guard v1.0.0`
 * would read `/p` as the repo and `arrow-guard` as the tag.
 */
function positionals(argv) {
  const out = [];
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token.startsWith("--")) {
      if (VALUE_FLAGS.has(token)) index += 1;
      continue;
    }
    out.push(token);
  }
  return out;
}

/** The value of a flag, or undefined. */
function flagValue(argv, name) {
  const index = argv.indexOf(name);
  if (index < 0) return undefined;
  return argv[index + 1];
}

function fail(message, code = 1) {
  process.stderr.write(`error: ${message}\n`);
  process.exit(code);
}

function projectRoot() {
  const value = flagValue(args, "--project");
  return value ? resolve(value) : process.cwd();
}

/** The family checkouts under a root, by directory name. */
function checkouts(root) {
  if (!existsSync(root)) return new Map();
  const found = new Map();
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    found.set(entry.name, join(root, entry.name));
  }
  return found;
}

/** The project's record, or an empty one. */
function readProject(root) {
  const path = join(root, PROJECT_RECORD);
  if (!existsSync(path)) return { repos: {} };
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    fail(`the project record at ${path} is not readable JSON`);
  }
}

function writeProject(root, project) {
  mkdirSync(join(root, dirname(PROJECT_RECORD)), { recursive: true });
  writeFileSync(join(root, PROJECT_RECORD), `${JSON.stringify(project, null, 2)}\n`, "utf8");
}

/**
 * The paths the project's config says to scan, or null when it names
 * none. A guard run with no explicit paths walks these; a path named on
 * the command line is the user's and overrides the config.
 */
function configScanPaths(root) {
  if (!existsSync(join(root, PROJECT_CONFIG))) return null;
  let config;
  try {
    config = readConfig(root, FAMILY_NAMES);
  } catch (error) {
    if (error instanceof ConfigError) fail(error.message);
    throw error;
  }
  const scans = config?.scan_paths ?? [];
  return scans.length > 0 ? scans : null;
}

/**
 * A manifest token that names one of the repo's own files, made
 * absolute against the vendored copy.
 *
 * A command runs from the PROJECT ROOT, so a bare relative token would
 * look for the repo's script in the consumer's tree. A token the
 * vendored copy does not have (an interpreter like "node") is left
 * alone and found on the PATH.
 */
function vendorToken(vendorPath, token) {
  const inVendor = resolve(vendorPath, token);
  return existsSync(inVendor) ? inVendor : token;
}

/**
 * Run a vendored command with the consumer's stdio, and exit as it
 * exits. A non-zero exit is the command's verdict, not a crash, so the
 * control plane passes the status on instead of printing a stack.
 */
function runChild(program, argv, cwd) {
  try {
    execFileSync(program, argv, { cwd, stdio: "inherit" });
  } catch (error) {
    const status = error.status ?? error.exitCode;
    if (typeof status === "number") process.exit(status);
    throw error;
  }
  process.exit(0);
}

// -- the commands ------------------------------------------------------------

function cmdCatalog() {
  console.log("the Arrow family:");
  for (const repo of catalog()) {
    console.log(`  ${repo.name.padEnd(20)} ${repo.summary}`);
  }
  console.log("");
  console.log("  a family's own commands run through the vendored copy:");
  console.log("    arrow <repo> <command...>");
}

function cmdDoctor() {
  const root = projectRoot();
  const present = checkouts(join(root, VENDOR_DIR));
  const project = readProject(root);

  console.log(`the project: ${root}`);
  console.log(`  vendored repos: ${present.size}`);

  if (present.size === 0) {
    console.log("");
    console.log("  no repo is vendored yet. Run: arrow pull <repo> --tag <tag>");
    return;
  }

  for (const [name, path] of present) {
    const manifestPath = join(path, MANIFEST_NAME);
    if (!existsSync(manifestPath)) {
      console.log(`  ${name}: present, ships no manifest, mounts nothing`);
      continue;
    }
    try {
      const manifest = parseManifest(manifestPath, readFileSync(manifestPath, "utf8"));
      const declared = manifest.delegate
        ? `delegates its surface to ${manifest.delegate.argv[0]}`
        : manifest.commands.map((command) => command.name).join(", ");
      console.log(`  ${name}: ${declared}`);
    } catch (error) {
      if (error instanceof ManifestError) {
        console.log(`  ${name}: the manifest is malformed, and it is refused`);
        console.log(`    ${error.message}`);
        continue;
      }
      throw error;
    }
  }

  const recorded = Object.keys(project.repos ?? {});
  for (const name of recorded) {
    if (!present.has(name)) {
      console.log(`  ${name}: recorded at a tag but NOT vendored`);
    }
  }
}

function cmdSetup(rest) {
  const root = projectRoot();
  const project = readProject(root);
  const [repo, tag] = rest;

  if (repo && tag) {
    project.repos[repo] = { tag };
  }
  writeProject(root, project);
  console.log(`wrote ${join(root, PROJECT_RECORD)}`);
  if (repo && tag) console.log(`  ${repo} is pinned at ${tag}`);
}

function cmdPull(rest) {
  const root = projectRoot();
  const [repo] = rest;
  const tag = flagValue(args, "--tag");

  if (!repo) fail("usage: arrow pull <repo> --tag <tag>");
  if (!tag) fail("usage: arrow pull <repo> --tag <tag>");

  const member = familyMember(repo);
  if (!member) {
    fail(`there is no repo named "${repo}" in the family. The family is: ${FAMILY_NAMES.join(", ")}`);
  }

  const dest = join(root, VENDOR_DIR, repo);
  if (existsSync(dest)) {
    fail(`${relative(root, dest)} already exists. Remove it, or pull it into a clean project.`);
  }

  console.log(`pulling ${member.name} at ${tag}`);
  console.log(`  from ${member.repository}`);
  console.log(`  into ${relative(root, dest)}`);

  // The actual fetch is a git clone at the tag. It is done here rather
  // than in a library so the user sees the exact command it runs.
  mkdirSync(dest, { recursive: true });
  try {
    execFileSync(
      "git",
      ["clone", "--depth", "1", "--branch", tag, member.repository, dest],
      { stdio: "inherit" },
    );
  } catch (error) {
    rmSync(dest, { recursive: true, force: true });
    fail(`the clone failed: ${error.message}`);
  }

  // The provenance record, so the drift check knows what it is looking at.
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dest, encoding: "utf8" }).trim();
  writeFileSync(
    join(dest, ".arrow-vendor.json"),
    `${JSON.stringify({ repo, tag, commit, repository: member.repository }, null, 2)}\n`,
    "utf8",
  );

  const project = readProject(root);
  project.repos[repo] = { tag };
  writeProject(root, project);

  console.log(`  vendored at ${commit.slice(0, 12)}`);
  console.log("");
  console.log(`Customisation goes in ${relative(root, join(root, OVERLAY_DIR, repo))}/, never in the vendored copy.`);
}

/**
 * The file a vendored copy carries recording where it came from: the
 * repo name, the tag, the commit the tag resolved to, and the upstream
 * URL. `arrow pull` writes it, and it is the only thing `arrow vendor
 * check` trusts to say what the copy is supposed to be.
 */
function provenanceOf(path) {
  const provenancePath = join(path, ".arrow-vendor.json");
  if (!existsSync(provenancePath)) {
    return { finding: "no provenance file, so the vendored copy cannot be verified" };
  }
  let raw;
  try {
    raw = JSON.parse(readFileSync(provenancePath, "utf8"));
  } catch {
    return { finding: "the provenance file is not readable JSON, so the vendored copy cannot be verified" };
  }
  const record = raw ?? {};
  const named = (value) => typeof value === "string" && value.length > 0;
  if (!named(record.repo) || !named(record.tag) || !named(record.commit) || !named(record.repository)) {
    return {
      finding: "the provenance file is malformed, and it needs a repo, a tag, a commit and the repository it came from",
    };
  }
  return record;
}

/**
 * Resolve a ref to the commit it points at, peeling an annotated tag
 * the way `^{commit}` spells it. A ref that resolves to nothing gives
 * null.
 */
function peelCommit(cwd, ref) {
  try {
    return execFileSync("git", ["rev-parse", "--verify", `${ref}^{commit}`], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    return null;
  }
}

/**
 * The upstream tree at an exact commit: a bare fetch of just that tag
 * into a scratch repo, kept OUTSIDE the consumer's source tree, listed
 * as path -> git blob oid and removed again once read. `git archive
 * --remote` does not work against GitHub, so the exact tag is fetched
 * and listed instead. The consumer is never written to.
 *
 * Returns `{ entries }` or `{ finding }` when the upstream cannot be
 * reached or the tag does not resolve to the recorded commit.
 */
function fetchUpstreamTree({ repository, tag, commit }) {
  const scratch = mkdtempSync(join(tmpdir(), "arrow-vendor-"));
  try {
    execFileSync("git", ["init", "-q", "--bare", scratch], { stdio: ["ignore", "ignore", "ignore"] });
    try {
      execFileSync(
        "git",
        ["fetch", "--quiet", "--depth", "1", repository, `+refs/tags/${tag}:refs/tags/${tag}`],
        { cwd: scratch, stdio: ["ignore", "ignore", "pipe"] },
      );
    } catch {
      return {
        finding: `the tag "${tag}" could not be fetched from ${repository}, so the pin cannot be verified`,
      };
    }

    // A tag is a name a maintainer can move; the commit it points at is
    // the immutable thing the pin means. Resolve it the way `^{commit}`
    // spells it and refuse a tag that resolves to nothing.
    const tagged = peelCommit(scratch, `refs/tags/${tag}`);
    if (!tagged) {
      return {
        finding: `the tag "${tag}" does not resolve to a commit in ${repository}, so the pin cannot be verified`,
      };
    }
    if (tagged !== commit) {
      return {
        finding: `the tag ${tag} resolves to ${tagged.slice(0, 12)} but the record says ${commit.slice(0, 12)}`,
      };
    }

    // The exact upstream tree at that commit: path -> blob oid.
    const entries = new Map();
    const listing = execFileSync("git", ["ls-tree", "-r", "-z", `${commit}^{commit}`], {
      cwd: scratch,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    for (const record of listing.split("\0")) {
      if (!record) continue;
      const tab = record.indexOf("\t");
      const [, , oid] = record.slice(0, tab).split(" ");
      entries.set(record.slice(tab + 1), oid);
    }
    return { entries };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * The vendored copy's own files: every path except the managed
 * provenance record, mapped to the git blob hash of its bytes so the
 * oids line up with `ls-tree` with no git repo in the copy at all. A
 * symlink hashes its target string, the way git stores one.
 */
function vendoredTree(path) {
  const entries = new Map();
  const walk = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      // git cannot track a .git directory at any level, so it is never
      // upstream content and it is not part of the comparison.
      if (entry.name === ".git") continue;
      const full = join(dir, entry.name);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (rel === ".arrow-vendor.json") continue;
      if (entry.isDirectory()) {
        walk(full, rel);
        continue;
      }
      const bytes = entry.isSymbolicLink() ? Buffer.from(readlinkSync(full), "utf8") : readFileSync(full);
      entries.set(rel, createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex"));
    }
  };
  walk(path, "");
  return entries;
}

/**
 * What the vendored copy has that the exact upstream tree does not, and
 * what the upstream tree has that the copy does not, and what differs
 * in between. Both directions matter: an added file and a deleted one
 * are both drift.
 */
function treeDiff(upstream, vendored) {
  const added = [];
  const removed = [];
  const changed = [];
  for (const [rel, oid] of vendored) {
    const want = upstream.get(rel);
    if (!want) added.push(rel);
    else if (want !== oid) changed.push(rel);
  }
  for (const rel of upstream.keys()) {
    if (!vendored.has(rel)) removed.push(rel);
  }
  return { added, removed, changed };
}

function cmdVendorCheck() {
  const root = projectRoot();
  const vendorRoot = join(root, VENDOR_DIR);
  const present = checkouts(vendorRoot);

  if (present.size === 0) {
    console.log("arrow vendor check -- nothing is vendored");
    return;
  }

  const findings = [];
  for (const [name, path] of present) {
    const provenance = provenanceOf(path);
    if (provenance.finding) {
      findings.push(`${name}: ${provenance.finding}`);
      continue;
    }
    const { tag, commit } = provenance;

    // A nested clone is the older layout, and it can prove the pin on
    // its own: the tag ref, the commit it was pulled at, and any local
    // change. None of this consults the CONSUMER's git state.
    if (existsSync(join(path, ".git"))) {
      // A tag is a name a maintainer can move; the commit it points at
      // is the immutable thing the pin means. Resolve it the way
      // `^{commit}` spells it — that peels an annotated tag to its
      // commit too — and refuse a tag that resolves to nothing.
      const tagged = peelCommit(path, `refs/tags/${tag}`);
      if (!tagged) {
        findings.push(
          `${name}: the tag "${tag}" does not resolve to a commit in the vendored copy, so the pin cannot be verified`,
        );
        continue;
      }
      if (tagged !== commit) {
        findings.push(
          `${name}: the tag ${tag} resolves to ${tagged.slice(0, 12)} but the record says ${commit.slice(0, 12)}`,
        );
      }
      const head = peelCommit(path, "HEAD");
      if (head !== tagged) {
        findings.push(
          `${name}: the vendored copy is at ${head ? head.slice(0, 12) : "no commit"} but the tag ${tag} resolves to ${tagged.slice(0, 12)}`,
        );
      }
      // The provenance file is MANAGED: the control plane writes it, so
      // it is not a local change to the vendored copy. Every other
      // change is, tracked or not.
      const status = execFileSync("git", ["status", "--porcelain"], { cwd: path, encoding: "utf8" })
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .filter((line) => !line.endsWith(".arrow-vendor.json"));
      if (status.length > 0) {
        findings.push(`${name}: the vendored copy has local changes, and a vendored copy is never edited`);
      }
      continue;
    }

    // The ordinary tracked-tree case: vendored files as plain files in
    // the consumer's own tree, with no git of their own. Prove the copy
    // against the exact upstream tree at the recorded commit. Nothing
    // is written into the consumer: the fetch runs in a scratch repo
    // outside it and the scratch is removed again.
    const upstream = fetchUpstreamTree(provenance);
    if (upstream.finding) {
      findings.push(`${name}: ${upstream.finding}`);
      continue;
    }
    const vendored = vendoredTree(path);
    const { added, removed, changed } = treeDiff(upstream.entries, vendored);
    if (added.length > 0) {
      findings.push(`${name}: ${added.length} extra file(s) the tag ${tag} does not have: ${added.sort().join(", ")}`);
    }
    if (removed.length > 0) {
      findings.push(
        `${name}: ${removed.length} missing file(s) the tag ${tag} has but the copy does not: ${removed.sort().join(", ")}`,
      );
    }
    if (changed.length > 0) {
      findings.push(`${name}: ${changed.length} changed file(s) against the tag ${tag}: ${changed.sort().join(", ")}`);
    }
  }

  if (findings.length > 0) {
    console.error("arrow vendor check -- the vendor tree has drifted:");
    for (const finding of findings) console.error(`  ${finding}`);
    console.error("");
    console.error("Customisation belongs in the overlay, and an upgrade is a new pull at a new tag.");
    process.exit(1);
  }

  console.log(`arrow vendor check -- clean (${present.size} repo(s))`);
}

/**
 * `arrow libs sync|check`: the family's shared library.
 *
 * `sync` vendors the canonical modules into every family repo (or one,
 * with `--repo`) and prints what it touched. `check` parity-checks every
 * vendored copy's body against the canonical source and refuses a
 * hand-edited, stale, or missing copy, naming the file and what differs.
 */
function cmdLibs(rest) {
  const [sub, ...extra] = rest;
  const repo = flagValue(args, "--repo");
  if (extra.length > 0) fail(`usage: arrow libs ${sub ?? "sync|check"} [--repo <name>]`);
  try {
    if (sub === "sync") {
      const results = libsSync({ repo });
      for (const result of results) {
        console.log(`${`${result.module}:${result.repo}`.padEnd(36)} ${result.state}  (${result.path})`);
      }
      const touched = [...new Set(results.map((result) => result.repo))];
      console.log("");
      console.log(`arrow libs sync -- ${touched.join(", ")}`);
      return;
    }
    if (sub === "check") {
      const results = libsCheck({ repo });
      const bad = results.filter((result) => result.state !== "OK");
      for (const result of results) {
        console.log(`${`${result.module}:${result.repo}`.padEnd(36)} ${result.state}`);
      }
      if (bad.length > 0) {
        console.error("");
        console.error("arrow libs check -- the shared library has drifted:");
        for (const result of bad) {
          console.error(`  ${result.path}: ${result.detail}`);
        }
        console.error("");
        console.error("Run `arrow libs sync` to restore parity. The canonical source is the only place to fix it.");
        process.exit(1);
      }
      console.log("");
      console.log(`arrow libs check -- clean (${results.length} cop${results.length === 1 ? "y" : "ies"})`);
      return;
    }
    fail("usage: arrow libs sync|check [--repo <name>]");
  } catch (error) {
    fail(error.message);
  }
}

/**
 * The program that runs a command of a given kind.
 *
 * The manifest declares the kind, and the kind decides the runner, so a
 * command does not have to spell out "node" in its own argv.
 */
function runnerFor(kind) {
  if (kind === "node") return "node";
  if (kind === "python") return "python3";
  if (kind === "shell") return "sh";
  return null;
}

function cmdRun(repo, rest) {
  const root = projectRoot();
  const vendorRoot = join(root, VENDOR_DIR);
  const path = join(vendorRoot, repo);

  if (!existsSync(path)) {
    fail(`${repo} is not vendored into this project. Run: arrow pull ${repo} --tag <tag>`);
  }

  const manifestPath = join(path, MANIFEST_NAME);
  if (!existsSync(manifestPath)) {
    fail(`${repo} ships no manifest, so it has no command to run. Run its own CLI directly.`);
  }

  const manifest = parseManifest(manifestPath, readFileSync(manifestPath, "utf8"));
  const argv = rest.length > 0 ? rest : null;

  // A command runs from the PROJECT ROOT, not the vendored copy: the
  // paths a user names are the project's paths, and a command that
  // resolves them against its own directory scans the wrong tree and
  // reports "0 files" about a full one. The manifest's own tokens still
  // live in the vendored copy, so they resolve there first.
  if (manifest.delegate) {
    const tail = argv ? [...argv] : [];
    // `arrow <repo> guard` with no paths walks what the config scans.
    if (tail.length === 1 && tail[0] === "guard") {
      const scans = configScanPaths(root);
      if (scans) tail.push(...scans);
    }
    const [program, ...argsForProgram] = manifest.delegate.argv.map((token) =>
      vendorToken(path, token),
    );
    runChild(program, [...argsForProgram, ...tail], root);
    return;
  }

  const name = argv?.[0];
  if (!name) {
    console.log(`${repo} offers:`);
    for (const command of manifest.commands) {
      console.log(`  ${command.name.padEnd(12)} ${command.summary}`);
    }
    return;
  }

  const command = manifest.commands.find((entry) => entry.name === name);
  if (!command) {
    fail(`${repo} has no command named "${name}"`);
  }

  const runner = runnerFor(command.kind);
  if (!runner) {
    fail(`command "${command.name}" has kind "${command.kind}", which the control plane cannot run`);
  }

  let extra = argv.slice(1);

  // The guard is the family's scanner, and the paths it walks are the
  // project's. With none named on the command line it walks what the
  // config scans; an explicit path is the user's and overrides the config.
  if (command.name === "guard" && extra.length === 0) {
    const scans = configScanPaths(root);
    if (scans) extra = scans;
  }

  const tokens = command.argv.map((token) => vendorToken(path, token));

  // A shell command is one string, run by the shell. A node or python
  // command is a script and its arguments, run by that interpreter.
  if (command.kind === "shell") {
    const [script, ...scriptArgs] = tokens;
    const line = extra.length > 0 ? `${script} ${extra.join(" ")}` : script;
    runChild(runner, ["-c", line, ...scriptArgs], root);
    return;
  }

  const [script, ...argsForProgram] = tokens;
  runChild(runner, [script, ...argsForProgram, ...extra], root);
}

function cmdConfig() {
  const root = projectRoot();
  const path = join(root, PROJECT_CONFIG);

  if (!existsSync(path)) {
    console.log(`no config at ${PROJECT_CONFIG}`);
    console.log("");
    console.log("A project's config decides what it takes and how. Without one, it takes nothing.");
    console.log("The overlay template is in the operator kit.");
    return;
  }

  let config;
  try {
    config = readConfig(root, FAMILY_NAMES);
  } catch (error) {
    if (error instanceof ConfigError) {
      console.log("the config is malformed, and it is refused:");
      console.log(`  ${error.message}`);
      process.exit(1);
    }
    throw error;
  }

  console.log(`the config: ${PROJECT_CONFIG}`);
  console.log(`  owner:    ${config.owner ?? "(not set)"}`);
  console.log(`  repo:     ${config.repo ?? "(not set)"}`);
  console.log(`  repos:    ${config.repos?.length ? config.repos.join(", ") : "(none)"}`);
  console.log(`  scans:    ${config.scan_paths?.length ? config.scan_paths.join(", ") : "(none)"}`);
  console.log(`  css:      ${config.css_prefix ?? "(the default)"}`);
  console.log(`  stories:  ${config.story_variants?.length ? config.story_variants.join(", ") : "(none)"}`);
  console.log(`  ci:       ${config.ci?.length ? config.ci.join(" | ") : "(none)"}`);
  console.log(`  hooks:    ${config.hooks?.length ? config.hooks.map((hook) => hook.tag).join(", ") : "(none)"}`);

  // The repos the config names but the project has not vendored are a
  // finding, not a silent skip: it means the config and the tree
  // disagree about what the project takes.
  const present = checkouts(join(root, VENDOR_DIR));
  const missing = (config.repos ?? []).filter((name) => !present.has(name));
  if (missing.length > 0) {
    console.log("");
    console.log(`  named but NOT vendored: ${missing.join(", ")}`);
    console.log("  pull them with: arrow pull <repo> --tag <tag>");
  }
}

// -- the entry point ---------------------------------------------------------

function main() {
  const [command, ...rest] = positionals(args);

  switch (command) {
    case "catalog":
      return cmdCatalog();
    case "doctor":
      return cmdDoctor();
    case "config":
      return cmdConfig();
    case "setup":
      return cmdSetup(rest);
    case "pull":
      return cmdPull(rest);
    case "vendor":
      if (rest[0] === "check") return cmdVendorCheck();
      fail("usage: arrow vendor check");
      return;
    case "libs":
      return cmdLibs(rest);
    case undefined:
      cmdCatalog();
      return;
    default: {
      // Anything else is a family repo's own command, run through the
      // vendored copy.
      if (!familyMember(command)) {
        fail(`there is no command named "${command}". Run: arrow catalog`);
      }
      return cmdRun(command, rest);
    }
  }
}

main();
