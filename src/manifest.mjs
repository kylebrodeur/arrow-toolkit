/**
 * The family manifest.
 *
 * Each family repo ships a manifest declaring what it offers, and the
 * control plane reads it to mount one command group per repo. Adding a
 * command is a repo-side edit, so the control plane never grows a
 * per-repo wrapper.
 *
 * THE MANIFEST SHAPE.
 *
 * A repo declares EITHER named commands OR a whole-surface delegation.
 * Not both, and never neither.
 *
 *   [commands]
 *   name = "guard"
 *   summary = "Scan for the Arrow footguns."
 *   argv = ["node", "guard/cli.mjs"]
 *
 *   [delegate]
 *   summary = "The repo's own CLI owns the argument parsing."
 *   argv = ["node", "bin/thing.js"]
 *
 * `delegate` is for a repo whose own CLI owns its surface: the arguments
 * go to it verbatim and it decides what they mean.
 */

/** One named command.
 *
 * @typedef {object} ManifestCommand
 * @property {string} name
 * @property {string} summary
 * @property {"shell"|"node"|"python"|"probe"} kind
 * @property {string[]} argv
 * @property {string[]} [requires]
 * @property {number} [timeout]
 */
/** A whole-surface delegation to a repo's own CLI.
 *
 * @typedef {object} ManifestDelegate
 * @property {string} summary
 * @property {string[]} argv
 * @property {string[]} [requires]
 */
/** One repo's manifest.
 *
 * @typedef {object} Manifest
 * @property {ManifestCommand[]} commands
 * @property {ManifestDelegate|null} delegate
 */
/** The kinds the host implements. */
export const KINDS = ["shell", "node", "python", "probe"];

/** The kinds whose command needs a non-empty argv. */
export const ARGV_KINDS = ["shell", "node", "python"];

/** What a malformed manifest says. */
export class ManifestError extends Error {
  /**
   * @param {string} manifestFile - The manifest the problem is in.
   * @param {string} message - What is wrong with it.
   */
  constructor(manifestFile, message) {
    super(`${manifestFile}: ${message}`);
    this.name = "ManifestError";
    this.manifestFile = manifestFile;
  }
}

/**
 * Parse a manifest.
 *
 * Validation is fail closed at load time: a malformed manifest is an
 * error naming the manifest and the problem, never a silently skipped
 * command.
 */
export function parseManifest(manifestFile, text) {
  /** @type {ManifestCommand[]} */
  const commands = [];
  /** @type {ManifestDelegate | null} */
  let delegate = null;

  let data;
  try {
    data = parseToml(text);
  } catch (error) {
    throw new ManifestError(manifestFile, `invalid TOML: ${error.message}`);
  }

  // A table named ONCE is an object; a table named more than once is an
  // array of objects. A manifest with one command reads the same as a
  // manifest with several, so a single object becomes a one-item array.
  const rawCommands = data.commands;
  const commandList = Array.isArray(rawCommands)
    ? rawCommands
    : rawCommands && typeof rawCommands === "object"
      ? [rawCommands]
      : null;

  const hasCommands = commandList !== null;
  const hasDelegate = data.delegate != null && typeof data.delegate === "object";

  if (hasCommands && hasDelegate) {
    throw new ManifestError(manifestFile, "declare EITHER [commands] OR [delegate], not both");
  }
  if (!hasCommands && !hasDelegate) {
    throw new ManifestError(manifestFile, "missing [commands] or a [delegate] table");
  }

  if (hasDelegate) {
    const body = data.delegate;
    const argv = Array.isArray(body.argv) ? body.argv : [];
    if (argv.length === 0) {
      throw new ManifestError(manifestFile, "[delegate].argv must be a non-empty list");
    }
    if (typeof body.summary !== "string" || body.summary.length === 0) {
      throw new ManifestError(manifestFile, "[delegate].summary must be a non-empty string");
    }
    delegate = { summary: body.summary, argv, requires: asStringList(body.requires) };
    return { commands, delegate };
  }

  if (commandList.length === 0) {
    throw new ManifestError(manifestFile, "[commands] must be a non-empty list");
  }

  for (const body of commandList) {
    if (typeof body.name !== "string" || body.name.length === 0) {
      throw new ManifestError(manifestFile, "a command is missing a non-empty name");
    }
    if (typeof body.summary !== "string" || body.summary.length === 0) {
      throw new ManifestError(
        manifestFile,
        `command "${body.name}" is missing a non-empty summary`,
      );
    }
    if (!KINDS.includes(body.kind)) {
      throw new ManifestError(
        manifestFile,
        `command "${body.name}" has unknown kind "${body.kind}"; supported: ${KINDS.join(", ")}`,
      );
    }
    const argv = Array.isArray(body.argv) ? body.argv : [];
    if (ARGV_KINDS.includes(body.kind) && argv.length === 0) {
      throw new ManifestError(
        manifestFile,
        `command "${body.name}" (kind "${body.kind}") requires a non-empty argv`,
      );
    }
    if (body.timeout !== undefined && !Number.isInteger(body.timeout)) {
      throw new ManifestError(manifestFile, `command "${body.name}" timeout must be an integer`);
    }
    commands.push({
      name: body.name,
      summary: body.summary,
      kind: body.kind,
      argv,
      requires: asStringList(body.requires),
      timeout: body.timeout,
    });
  }

  return { commands, delegate };
}

/** A string list, or nothing. */
function asStringList(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    return null;
  }
  return value;
}

/**
 * A small TOML reader.
 *
 * The manifests are flat: tables, repeated tables, string keys, string
 * values, string lists, and integers. A full TOML parser is a dependency
 * the control plane does not need, and a partial reader that silently
 * accepts malformed input is worse than one that refuses it.
 *
 * A REPEATED table is an array of tables, which is how a manifest
 * declares more than one command:
 *
 *   [commands]
 *   name = "one"
 *
 *   [commands]
 *   name = "two"
 *
 * becomes `{ commands: [{ name: "one" }, { name: "two" }] }`.
 */
export function parseToml(text) {
  const root = {};
  let table = root;

  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) continue;

    const tableMatch = /^\[([^\]]+)\]$/.exec(line);
    if (tableMatch) {
      const name = tableMatch[1].trim();
      const existing = root[name];

      if (existing === undefined) {
        // The first time the table is named, it is an object. A repeated
        // table becomes an array of objects.
        table = {};
        root[name] = table;
      } else if (Array.isArray(existing)) {
        table = {};
        existing.push(table);
      } else {
        table = {};
        root[name] = [existing, table];
      }

      continue;
    }

    const keyMatch = /^([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec(line);
    if (!keyMatch) {
      throw new Error(`cannot read the line: ${line}`);
    }
    const key = keyMatch[1];
    table[key] = readValue(keyMatch[2].trim());
  }

  return root;
}

/** One TOML value: a string, an integer, or a list of strings. */
function readValue(raw) {
  if (raw.startsWith("[")) {
    if (!raw.endsWith("]")) throw new Error(`unclosed list: ${raw}`);
    const inner = raw.slice(1, -1).trim();
    if (inner.length === 0) return [];
    return inner.split(",").map((item) => readValue(item.trim()));
  }
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) {
    return raw.slice(1, -1);
  }
  if (/^-?\d+$/.test(raw)) return Number(raw);
  if (raw === "true") return true;
  if (raw === "false") return false;
  return raw;
}
