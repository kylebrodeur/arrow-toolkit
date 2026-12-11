/**
 * The shared library: vendor + parity-check the family's modules.
 *
 * `sync` copies each canonical module from the system's `libs/` checkout
 * into every target repo's `libs/` directory (VERBATIM bytes + the
 * vendored header pinning provenance + md5). The targets are the family
 * plus the control plane's own tree. `check` parity-checks every
 * vendored copy's BODY against the canonical bytes: any hand-edit, any
 * stale copy, any missing copy is a failure.
 *
 * THE SEAM.
 *
 * The canonical source is discovered in this order:
 *
 *   1. `$ARROW_SHARED_LIBS`, the explicit override;
 *   2. the sibling `libs/` directory next to the family checkouts;
 *   3. a failure with the fix line.
 *
 * `check` compares the BODY (everything after the header), not the whole
 * file, so the provenance header can differ without being a false
 * failure. `sync` writes the header as a leading comment. The results are
 * structured so the CLI and CI can print them.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FAMILY_NAMES } from "./registry.mjs";

/** The control plane's own repo: it carries a vendored copy too. */
const CONTROL_PLANE = "arrow-toolkit";

/**
 * The repos that carry a vendored copy: the family, then the control
 * plane's own tree, the way the toolkit vendors the seam into itself.
 */
export const TARGETS = Object.freeze([...FAMILY_NAMES, CONTROL_PLANE]);

/** The control plane's own root: the checkouts sit beside it. */
export const CONTROL_PLANE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The env var that overrides the canonical shared-library location. */
export const SHARED_LIBS_ENV = "ARROW_SHARED_LIBS";

/** The env var that overrides where the family checkouts live. */
export const FAMILY_ROOT_ENV = "ARROW_FAMILY_ROOT";

/** The vendored location in every target repo: `<repo>/libs/<module>`. */
export const VENDOR_SUBDIR = "libs";

/** The canonical modules the seam carries. */
export const MODULES = Object.freeze(["hooks.py", "test_hooks.py"]);

/**
 * The provenance header `sync` writes as a leading comment.
 *
 * It names where the copy came from and pins the canonical md5, so a
 * reader knows the copy is managed and where to report fixes. Its exact
 * shape is the contract `check` parses, so it does not change lightly.
 */
export const VENDORED_HEADER =
  "# Vendored from the shared library (libs/{module}) by `arrow libs sync`:\n" +
  "# family repo: {repo}, md5 {md5}. Canonical source of truth; report\n" +
  "# fixes there, not here.\n";

/** The marker that ends the header block. */
const HEADER_END = "not here.\n";

/** The md5 of a file's bytes. */
export function md5Of(path) {
  return createHash("md5").update(readFileSync(path)).digest("hex");
}

/**
 * The canonical checkout: `$ARROW_SHARED_LIBS` > sibling dir > error.
 *
 * The env var names a directory that holds `libs/`; the sibling case is
 * the `libs/` directory itself beside the family checkouts. A path that
 * holds no `libs/` is a misconfiguration, and the fix line says so.
 */
export function sharedLibsRoot() {
  const override = (process.env[SHARED_LIBS_ENV] ?? "").trim();
  const root = override ? resolve(override) : dirname(CONTROL_PLANE_ROOT);
  if (existsSync(join(root, VENDOR_SUBDIR))) return root;
  throw new Error(
    `the shared library was not found at ${join(root, VENDOR_SUBDIR)}; ` +
      `check out the system repo beside the family checkouts ` +
      `(or set ${SHARED_LIBS_ENV}=/path/to/arrow-toolkit-system)`,
  );
}

/**
 * The root that holds the family checkouts: `$ARROW_FAMILY_ROOT` > the
 * directory beside the control plane (the system checkout) > as given.
 */
export function familyRoot() {
  const override = (process.env[FAMILY_ROOT_ENV] ?? "").trim();
  return override ? resolve(override) : dirname(CONTROL_PLANE_ROOT);
}

/**
 * The vendored body: everything after the 3-line header comment block.
 *
 * A headerless copy IS its whole body, so a stray edit to a copy without
 * a header is still a parity failure.
 */
export function bodyAfterHeader(text) {
  if (text.startsWith("# Vendored from") && text.includes(HEADER_END)) {
    return text.slice(text.indexOf(HEADER_END) + HEADER_END.length);
  }
  return text;
}

/** The repos a `--repo` selection covers. */
export function selectedRepos(repoFlag) {
  if (!repoFlag) return [...TARGETS];
  const wanted = repoFlag
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  for (const name of wanted) {
    if (!TARGETS.includes(name)) {
      throw new Error(`there is no repo named "${name}" in the seam; the targets are ${TARGETS.join(", ")}`);
    }
  }
  return wanted;
}

/**
 * Parity-check each vendored copy's BODY against the canonical bytes.
 *
 * Returns one structured record per module and repo:
 * `{ module, repo, state, path, detail? }`, where state is one of
 *
 *   OK      the copy's body byte-matches the canonical body
 *   MISSING the copy does not exist
 *   STALE   the header pins an older md5: upstream moved or the copy is old
 *   DRIFT   the body differs from the canonical body: a hand edit
 */
export function check({ repo, reposRoot = familyRoot(), libsRoot = sharedLibsRoot() } = {}) {
  const root = libsRoot;
  const results = [];
  for (const module of MODULES) {
    const canonical = join(root, VENDOR_SUBDIR, module);
    const canonicalBody = readFileSync(canonical, "utf8");
    const canonicalMd5 = md5Of(canonical);
    for (const name of selectedRepos(repo)) {
      const target = join(reposRoot, name, VENDOR_SUBDIR, module);
      const record = { module, repo: name, state: "OK", path: target };
      if (!existsSync(target)) {
        record.state = "MISSING";
        record.detail = "no vendored copy; run `arrow libs sync` to create it";
        results.push(record);
        continue;
      }
      const text = readFileSync(target, "utf8");
      const match = /^# Vendored from[\s\S]{0,600}?md5 ([0-9a-f]{32})/.exec(text);
      const headerMd5 = match ? match[1] : null;
      if (bodyAfterHeader(text) !== canonicalBody) {
        record.state = "DRIFT";
        record.detail = "the body differs from the canonical source: a hand-edited copy";
      } else if (headerMd5 !== canonicalMd5) {
        record.state = "STALE";
        record.detail = `the header pins md5 ${headerMd5 ?? "none"} but the canonical source is md5 ${canonicalMd5}`;
      }
      results.push(record);
    }
  }
  return results;
}

/**
 * Copy the canonical modules into every family repo + write the vendored
 * header as a leading comment.
 *
 * Returns one structured record per module and repo:
 * `{ module, repo, state: "SYNCED", path, md5 }`.
 */
export function sync({ repo, reposRoot = familyRoot(), libsRoot = sharedLibsRoot() } = {}) {
  const root = libsRoot;
  const results = [];
  for (const module of MODULES) {
    const canonical = join(root, VENDOR_SUBDIR, module);
    const canonicalMd5 = md5Of(canonical);
    const canonicalText = readFileSync(canonical, "utf8");
    for (const name of selectedRepos(repo)) {
      const target = join(reposRoot, name, VENDOR_SUBDIR, module);
      mkdirSync(dirname(target), { recursive: true });
      const header = VENDORED_HEADER.replaceAll("{module}", module)
        .replaceAll("{repo}", name)
        .replaceAll("{md5}", canonicalMd5);
      writeFileSync(target, header + canonicalText, "utf8");
      results.push({ module, repo: name, state: "SYNCED", path: target, md5: canonicalMd5 });
    }
  }
  return results;
}
