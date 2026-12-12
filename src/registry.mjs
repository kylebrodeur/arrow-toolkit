/**
 * The registry: the family repos the control plane knows about.
 *
 * The registry is the family list. It is the ONE place that names the
 * repos, so the control plane never grows a wrapper per repo and the
 * family order is stated once.
 *
 * THE FAMILY.
 *
 * | Repo | What it is |
 * |---|---|
 * | `arrow-guard` | The scanner. |
 * | `arrow-skills` | The conventions. |
 * | `arrow-components` | The copy-ready pieces. |
 * | `arrow-tooling` | The generators and the design IR. |
 * | `arrow-router` | The routing and the navigation lifecycle. |
 * | `arrow-storyviewer` | Story discovery, routes, canvas, chrome, and lifecycle. |
 * | `shopfront-ui` | The generic Shopfront browser views and commerce UI. |
 *
 * Framework-free Shopfront packages (`shopfront-libs` and `shopfront-ops`)
 * are not Arrow family members and are not listed here.
 *
 * The order is the family's order, and it is the order the commands
 * appear in.
 */

/** The family, in order. */
export const FAMILY = Object.freeze([
  {
    name: "arrow-guard",
    summary: "Scan for the Arrow footguns that pass tsc and fail at render.",
    repository: "https://github.com/kylebrodeur/arrow-guard",
    kind: "source",
  },
  {
    name: "arrow-skills",
    summary: "The conventions: the rulebook, the API reference, and the practices.",
    repository: "https://github.com/kylebrodeur/arrow-skills",
    kind: "source",
  },
  {
    name: "arrow-components",
    summary: "The copy-ready pieces: the component contract, the host helpers, the stories.",
    repository: "https://github.com/kylebrodeur/arrow-components",
    kind: "source",
  },
  {
    name: "arrow-tooling",
    summary: "The design IR, the adapters, and the generators.",
    repository: "https://github.com/kylebrodeur/arrow-tooling",
    kind: "source",
  },
  {
    name: "arrow-router",
    summary: "Navigo-backed typed routing, link interception, and transition ownership.",
    repository: "https://github.com/kylebrodeur/arrow-router",
    kind: "source",
  },
  {
    name: "arrow-storyviewer",
    summary: "Story discovery, canonical routes, responsive canvas, consumer chrome, and lifecycle.",
    repository: "https://github.com/kylebrodeur/arrow-storyviewer",
    kind: "source",
  },
  {
    name: "shopfront-ui",
    summary: "The Shopfront product's generic Arrow browser views and commerce UI.",
    repository: "https://github.com/kylebrodeur/shopfront-ui",
    kind: "source",
  },
]);

/** The family's names, in order. */
export const FAMILY_NAMES = Object.freeze(FAMILY.map((repo) => repo.name));

/**
 * The family member with a name.
 *
 * Returns null for a name that is not in the family, so a caller can
 * say "there is no such repo" rather than crash.
 */
export function familyMember(name) {
  return FAMILY.find((repo) => repo.name === name) ?? null;
}

/**
 * The families the registry knows about, for the catalog output.
 */
export function catalog() {
  return FAMILY.map((repo) => ({ ...repo }));
}
