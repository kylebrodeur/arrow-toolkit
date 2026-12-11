/**
 * The project's config: what it takes and how.
 *
 * The config is ONE TOML file at `.arrow/kit.toml`, and it decides
 * everything: which family repos the project takes, which paths the
 * scanner walks, which CSS prefix it uses, which story variants it
 * wants, and which CI commands are the real ones.
 *
 * **The config decides, and the family never changes because of it.** A
 * project that wants a different guard rule writes it in its own
 * overlay. The public repos do not grow a knob for one project.
 *
 * The keys are FLAT. A key under a section is a key the loader never
 * sees, so the loader reads `scan_paths` at the top level and a
 * sectioned key is silently ignored. That is a footgun worth naming,
 * so the reader refuses a sectioned key rather than ignoring it.
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseToml } from "./manifest.mjs";

/** The keys a config may declare. */
export const CONFIG_KEYS = Object.freeze([
  "owner",
  "repo",
  "repos",
  "scan_paths",
  "css_prefix",
  "story_variants",
  "ci",
  "prose_banned",
  "prose_skip_patterns",
  "hooks",
  "repo_prefix",
  "repo_suffix",
]);

/** The keys whose value is a list of strings. */
const LIST_KEYS = Object.freeze([
  "repos",
  "scan_paths",
  "story_variants",
  "ci",
  "prose_banned",
  "prose_skip_patterns",
]);

/** What a malformed config says. */
export class ConfigError extends Error {
  /**
   * @param {string} configFile - The config the problem is in.
   * @param {string} message - What is wrong with it.
   */
  constructor(configFile, message) {
    super(`${configFile}: ${message}`);
    this.name = "ConfigError";
    this.configFile = configFile;
  }
}

/**
 * Read a project's config.
 *
 * Returns null when there is no config, because a project without one
 * is a project that has not chosen yet, not a broken project.
 *
 * @param {string} root - The project root.
 * @param {string[]} [knownRepos] - The family repos, so a config that
 *   names a repo outside the family is refused.
 */
export function readConfig(root, knownRepos = []) {
  const path = join(root, ".arrow", "kit.toml");
  if (!existsSync(path)) return null;

  let data;
  try {
    data = parseToml(readFileSync(path, "utf8"));
  } catch (error) {
    throw new ConfigError(path, `invalid TOML: ${error.message}`);
  }

  // A sectioned key is a key the loader never reads, and a key that is
  // silently ignored looks exactly like a key that works. So a config
  // with a table in it is refused.
  //
  // A table reads back as an object, and a value that is a plain string
  // or a list is a key. So the shape tells the two apart, and the
  // message says which one it is.
  for (const [key, value] of Object.entries(data)) {
    if (CONFIG_KEYS.includes(key)) continue;

    if (value && typeof value === "object" && !Array.isArray(value)) {
      throw new ConfigError(
        path,
        `the keys are FLAT, and a section is a key the loader never sees: ${key}`,
      );
    }

    throw new ConfigError(path, `unknown key "${key}"`);
  }

  for (const key of LIST_KEYS) {
    const value = data[key];
    if (value === undefined) continue;
    if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
      throw new ConfigError(path, `"${key}" must be a list of strings`);
    }
  }

  for (const key of ["owner", "repo", "css_prefix", "repo_prefix", "repo_suffix"]) {
    const value = data[key];
    if (value !== undefined && typeof value !== "string") {
      throw new ConfigError(path, `"${key}" must be a string`);
    }
  }

  if (Array.isArray(data.hooks)) {
    for (const hook of data.hooks) {
      if (!hook || typeof hook !== "object" || typeof hook.tag !== "string") {
        throw new ConfigError(path, 'every hook needs a "tag"');
      }
    }
  }

  if (knownRepos.length > 0 && Array.isArray(data.repos)) {
    const unknown = data.repos.filter((name) => !knownRepos.includes(name));
    if (unknown.length > 0) {
      throw new ConfigError(
        path,
        `these repos are not in the family: ${unknown.join(", ")}. The family is: ${knownRepos.join(", ")}`,
      );
    }
  }

  return { path, ...data };
}

/**
 * The project's config, or an empty one.
 *
 * A project with no config still has one: it takes nothing and scans
 * nothing. That is a valid state, and the caller decides what to do
 * about it.
 */
export function configOrEmpty(root, knownRepos = []) {
  return readConfig(root, knownRepos) ?? { path: null };
}
