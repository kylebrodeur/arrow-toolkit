import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { scanArrowSource, type ArrowFinding, type ArrowRule } from "../guard/arrow-guard.ts";

const root = join(import.meta.dirname, "..");

/**
 * The roots to scan.
 *
 * The toolkit scans ITSELF, so the guard is known to be clean against the
 * code that ships it. A host repo that vendors this test points it at its
 * own roots by setting ARROW_SCAN_ROOTS.
 */
const SCAN_ROOTS = process.env.ARROW_SCAN_ROOTS
  ? process.env.ARROW_SCAN_ROOTS.split(",").map((entry) => entry.trim()).filter(Boolean)
  : ["guard", "scripts"];

const SKIP_DIRS = new Set(["node_modules", "dist", "test", "tests", "e2e", ".codegraph"]);

function sourceFiles(dir: string, out: string[] = []): string[] {
  let entries: string[] = [];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const info = statSync(full);
    if (info.isDirectory()) sourceFiles(full, out);
    else if (/\.(ts|tsx|js|mjs)$/.test(name) && !/\.(test|spec|d)\.ts$/.test(name)) out.push(full);
  }
  return out;
}

function scan(code: string): ArrowRule[] {
  return scanArrowSource("fixture.ts", code).map((f) => f.rule);
}

describe("the Arrow guard finds each footgun", () => {
  it("flags a function binding inside a list row of a function binding", () => {
    const bad = `const t = html\`<nav>\${() => items.map((i) => html\`<a class="\${() => (cur === i ? "on" : "")}">x</a>\`.key(i))}</nav>\`;`;
    expect(scan(bad)).toEqual(["nested-binding-in-list"]);
  });

  it("accepts a plain value computed inside the outer binding and event handlers in rows", () => {
    const good = `const t = html\`<nav>\${() => { const c = cur; return items.map((i) => html\`<a class="\${c === i ? "on" : ""}" @click="\${() => go(i)}">x</a>\`.key(i)); }}</nav>\`;`;
    expect(scan(good)).toEqual([]);
  });

  it("flags rows with handlers or form state that have no key", () => {
    const handlers = `const r = () => html\`<ul>\${() => items.map((i) => html\`<li @click="\${() => go(i)}">x</li>\`)}</ul>\`;`;
    const form = `const r = () => html\`<ul>\${() => items.map((i) => html\`<li><input value="\${i}"></li>\`)}</ul>\`;`;
    const keyed = `const r = () => html\`<ul>\${() => items.map((i) => html\`<li @click="\${() => go(i)}">x</li>\`.key(i.id))}</ul>\`;`;
    expect(scan(handlers)).toEqual(["unkeyed-stateful-row"]);
    expect(scan(form)).toEqual(["unkeyed-stateful-row"]);
    expect(scan(keyed)).toEqual([]);
  });

  it("flags a slot that is a function in one branch only", () => {
    const bad = `const t = html\`<p>\${live ? () => state.n : state.n}</p>\`;`;
    const good = `const t = html\`<p>\${() => (live ? state.n : 0)}</p>\`;`;
    expect(scan(bad)).toEqual(["mixed-slot-kind"]);
    expect(scan(good)).toEqual([]);
  });

  it("flags a partial attribute value and a literal HTML comment", () => {
    const partial = `const t = html\`<p class="tab \${() => on}">x</p>\`;`;
    const whole = `const t = html\`<p class="\${() => (on ? "tab on" : "tab")}">x</p>\`;`;
    const comment = "const t = html`<p><!-- note -->x</p>`;";
    expect(scan(partial)).toEqual(["partial-attribute"]);
    expect(scan(whole)).toEqual([]);
    expect(scan(comment)).toEqual(["html-comment"]);
  });

  it("flags raw HTML writes with non-literal values", () => {
    expect(scan("el.innerHTML = userText;")).toEqual(["raw-html"]);
    expect(scan("el.innerHTML = '<b>fixed</b>';")).toEqual([]);
    expect(scan("el.insertAdjacentHTML('beforeend', userText);")).toEqual(["raw-html"]);
    expect(scan('const t = html`<p .innerHTML="${userText}"></p>`;')).toEqual(["raw-html"]);
  });

  it("flags a DOM type held in reactive state", () => {
    expect(scan("const s = reactive<{ anchor: HTMLElement | null }>({ anchor: null });")).toEqual([
      "dom-in-reactive",
    ]);
  });

  it("flags classList changes on a node found by selector", () => {
    expect(scan('host.querySelector(".page")?.classList.toggle("on", true);')).toEqual([
      "classlist-on-queried-node",
    ]);
    expect(scan('const el = make(); el.classList.add("on");')).toEqual([]);
  });

  it("flags a `:name` attribute binding, the ui-lab Button `:disabled` case", () => {
    const bad = 'const t = html`<button :disabled="${() => off}">go</button>`;';
    const bare = "const t = html`<button :disabled=${off}>go</button>`;";
    const good = 'const t = html`<button disabled="${() => (off ? "" : false)}">go</button>`;';
    const literal = 'const t = html`<button :disabled="true">go</button>`;';
    const other = 'const t = html`<svg><use xlink:href="${href}"></use></svg>`;';
    expect(scan(bad)).toEqual(["colon-binding"]);
    expect(scan(bare)).toEqual(["colon-binding"]);
    expect(scan(good)).toEqual([]);
    expect(scan(literal)).toEqual([]);
    expect(scan(other)).toEqual([]);
  });

  it("honors an arrow-ok comment on the line or the line above", () => {
    expect(scan("// arrow-ok: sanitized upstream\nel.innerHTML = clean;")).toEqual([]);
    expect(scan("el.innerHTML = clean; // arrow-ok: sanitized upstream")).toEqual([]);
    expect(scan("// arrow-ok:\nel.innerHTML = clean;")).toEqual(["raw-html"]);
  });
});

describe("the source tree", () => {
  it("has no Arrow footguns (waive a deliberate case with `// arrow-ok: reason`)", () => {
    const failures: string[] = [];
    for (const dir of SCAN_ROOTS) {
      for (const file of sourceFiles(join(root, dir))) {
        const findings: ArrowFinding[] = scanArrowSource(file, readFileSync(file, "utf8"));
        const seen = new Set<string>();
        for (const f of findings) {
          const line = `${relative(root, file)}:${f.line} [${f.rule}] ${f.message}`;
          if (!seen.has(line)) failures.push(line);
          seen.add(line);
        }
      }
    }
    expect(failures).toEqual([]);
    // WHY: this scans every source file in the repo and passes alone in seconds, but misses the
    // 5 second default whenever the whole suite runs in parallel.
  }, 60_000);
});
