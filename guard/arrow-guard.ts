// Static scan for Arrow 1.0.6 footguns. Rules and reasons: docs/arrow-in-labs.md.
//
// A finding can be waived with `// arrow-ok: reason` on the flagged line or
// the line above it.
//
// TypeScript is resolved at RUNTIME rather than imported, because the guard
// is vendored into repos whose own TypeScript is the one that matters. The
// version in the repo being scanned is the version whose parser decides what
// the source means, so the guard uses that one. The search order is: the
// toolkit's own node_modules, then the nearest node_modules walking up from
// the file being scanned, then the toolkit's own.
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type * as tsTypes from "typescript";

type TypeScriptModule = typeof tsTypes;

/**
 * Resolve TypeScript for one scanned file.
 *
 * The lookup walks UP from the file being scanned, because that is where a
 * vendored repo keeps its dependencies. A monorepo with a hoisted install
 * finds it at the workspace root; a single-package repo finds it in its own
 * node_modules.
 */
export function resolveTypeScript(fromFile: string): TypeScriptModule {
  const attempts: string[] = [];

  // The file's own directory, walking up to the filesystem root.
  let directory = dirname(resolve(fromFile));
  while (true) {
    attempts.push(resolve(directory, "node_modules/typescript"));
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }

  // The toolkit's own, for the case where the host repo has none. This
  // is the fallback that lets a repo without TypeScript still run the
  // guard: the toolkit ships it as a dependency.
  const toolkitDirectory = dirname(fileURLToPath(import.meta.url));
  attempts.push(resolve(toolkitDirectory, "../node_modules/typescript"));
  attempts.push(resolve(toolkitDirectory, "../../node_modules/typescript"));

  for (const attempt of attempts) {
    try {
      // The attempt is a DIRECTORY (the package folder), so it is
      // required by its package entry rather than by its bare name.
      const packageJson = resolve(attempt, "package.json");
      const require = createRequire(packageJson);
      return require(resolve(attempt, "lib/typescript.js")) as TypeScriptModule;
    } catch {
      // Try the next one.
    }
  }

  throw new Error(
    `could not resolve "typescript" for ${fromFile}.\n` +
      `The guard needs TypeScript to parse the source, and it uses the repo's own\n` +
      `version so that the parser deciding what the source means is the same one\n` +
      `the repo's build uses. Install it as a dev dependency:\n` +
      `  pnpm add -D typescript\n`,
  );
}

/**
 * The TypeScript the scanner uses.
 *
 * It is resolved LAZILY, per file, because the file being scanned is
 * what tells us where the repo's dependencies are. The CLI lives in
 * node_modules when it is installed, so resolving from the CLI's own
 * path finds the toolkit's TypeScript, not the consumer's.
 *
 * The resolution is cached per directory, because a repo has one
 * node_modules and many files in it.
 */
const resolvedByDirectory = new Map<string, TypeScriptModule>();

function typeScriptFor(fileName: string): TypeScriptModule {
  const directory = dirname(resolve(fileName));
  const cached = resolvedByDirectory.get(directory);
  if (cached) return cached;
  const module = resolveTypeScript(fileName);
  resolvedByDirectory.set(directory, module);
  return module;
}

export type ArrowRule =
  | "nested-binding-in-list"
  | "unkeyed-stateful-row"
  | "mixed-slot-kind"
  | "partial-attribute"
  | "html-comment"
  | "raw-html"
  | "dom-in-reactive"
  | "classlist-on-queried-node"
  | "colon-binding";

export interface ArrowFinding {
  rule: ArrowRule;
  line: number;
  message: string;
}

const ROW_STATE_TAGS = /<(input|textarea|select|details|dialog|audio|video)\b/i;
const LIST_METHODS = new Set(["map", "flatMap"]);

/**
 * The literal HTML comment opener.
 *
 * Arrow uses HTML comments as its expression-slot markers, so a literal
 * comment inside a template is the footgun this guard looks for. The
 * marker is built from parts so that THIS FILE, which is itself scanned,
 * does not contain the literal sequence.
 */
const HTML_COMMENT_OPEN = `<${"!--"}`;
const DOM_TYPES = /\b(HTML\w*Element|SVGElement|Element|Node|Document|Window|Event)\b/;

function isHtmlTag(ts: TypeScriptModule, node: tsTypes.Node): node is tsTypes.TaggedTemplateExpression {
  return (
    ts.isTaggedTemplateExpression(node) &&
    ts.isIdentifier(node.tag) &&
    (node.tag.text === "html" || node.tag.text === "svg")
  );
}

function isFunctionNode(ts: TypeScriptModule, node: tsTypes.Node): node is tsTypes.ArrowFunction | tsTypes.FunctionExpression {
  return ts.isArrowFunction(node) || ts.isFunctionExpression(node);
}

function unwrap(ts: TypeScriptModule, node: tsTypes.Expression): tsTypes.Expression {
  let current = node;
  while (ts.isParenthesizedExpression(current) || ts.isAsExpression(current)) {
    current = current.expression;
  }
  return current;
}

interface Span {
  expression: tsTypes.Expression;
  /** Text of the template up to this span, with the earlier spans replaced by a placeholder. */
  before: string;
  after: string;
  kind: "text" | "attr" | "event";
  partial: boolean;
}

/** Walks a tagged template's quasis and says, for each span, where it sits (text, attribute, event). */
function readSpans(ts: TypeScriptModule, tpl: tsTypes.TaggedTemplateExpression): Span[] {
  const spans: Span[] = [];
  const template = tpl.template;
  if (ts.isNoSubstitutionTemplateLiteral(template)) return spans;
  const quasis = [template.head.text, ...template.templateSpans.map((s) => s.literal.text)];
  let inTag = false;
  let quote = "";
  let attrName = "";
  let valueHasText = false;
  const feed = (text: string) => {
    for (let i = 0; i < text.length; i++) {
      const ch = text[i] ?? "";
      if (!inTag) {
        if (ch === "<" && /[a-zA-Z]/.test(text[i + 1] ?? "")) {
          inTag = true;
          quote = "";
          attrName = "";
        }
        continue;
      }
      if (quote) {
        if (ch === quote) {
          quote = "";
          attrName = "";
        } else valueHasText = true;
        continue;
      }
      if (ch === ">") {
        inTag = false;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        valueHasText = false;
        continue;
      }
      if (/[\s]/.test(ch)) attrName = "";
      else if (ch !== "=") attrName += ch;
    }
  };
  for (let i = 0; i < template.templateSpans.length; i++) {
    feed(quasis[i] ?? "");
    const next = quasis[i + 1] ?? "";
    const inQuote = inTag && quote !== "";
    let kind: Span["kind"] = "text";
    let partial = false;
    if (inQuote) {
      kind = attrName.startsWith("@") ? "event" : "attr";
      partial = valueHasText || !next.startsWith(quote);
    }
    spans.push({
      expression: template.templateSpans[i]!.expression,
      before: quasis[i] ?? "",
      after: next,
      kind,
      partial,
    });
    // A span inside an attribute value counts as value text for the rest of that value.
    if (inQuote) valueHasText = true;
  }
  return spans;
}

function rowReturns(ts: TypeScriptModule, callback: tsTypes.Node): tsTypes.Expression[] {
  const out: tsTypes.Expression[] = [];
  if (!isFunctionNode(ts, callback)) return out;
  if (!ts.isBlock(callback.body)) {
    out.push(unwrap(ts, callback.body));
    return out;
  }
  const visit = (node: tsTypes.Node) => {
    if (node !== callback && isFunctionNode(ts, node)) return;
    if (ts.isReturnStatement(node) && node.expression) out.push(unwrap(ts, node.expression));
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(callback.body, visit);
  return out;
}

function templateText(ts: TypeScriptModule, tpl: tsTypes.TaggedTemplateExpression): string {
  const t = tpl.template;
  if (ts.isNoSubstitutionTemplateLiteral(t)) return t.text;
  return [t.head.text, ...t.templateSpans.map((s) => s.literal.text)].join("\u0000");
}

export function scanArrowSource(
  fileName: string,
  source: string,
  options: { anyNesting?: boolean } = {},
): ArrowFinding[] {
  // The TypeScript that parses THIS file, resolved from the repo the
  // file lives in.
  const ts = typeScriptFor(fileName);
  const kind = /\.(js|mjs)$/.test(fileName) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.ES2022, true, kind);
  const lines = source.split("\n");
  const findings: ArrowFinding[] = [];
  const lineOf = (node: tsTypes.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const waived = (line: number) =>
    /arrow-ok:\s*\S/.test(lines[line - 1] ?? "") || /arrow-ok:\s*\S/.test(lines[line - 2] ?? "");
  const add = (rule: ArrowRule, node: tsTypes.Node, message: string, owner?: tsTypes.Node) => {
    const line = lineOf(node);
    if (!waived(line) && !(owner && waived(lineOf(owner)))) findings.push({ rule, line, message });
  };

  // Nested rows: inside a function binding, a `.map` row template with its own function binding.
  const checkNested = (expr: tsTypes.Expression) => {
    const visit = (node: tsTypes.Node, inRow: boolean) => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        LIST_METHODS.has(node.expression.name.text)
      ) {
        const callback = node.arguments[0];
        if (callback) visit(callback, true);
        visit(node.expression.expression, inRow);
        return;
      }
      if (inRow && isHtmlTag(ts, node)) {
        for (const span of readSpans(ts, node)) {
          const e = unwrap(ts, span.expression);
          if (span.kind !== "event" && isFunctionNode(ts, e)) {
            add(
              "nested-binding-in-list",
              e,
              "function binding inside a list row of a function binding; compute a plain value in the outer binding",
            );
          }
        }
      }
      ts.forEachChild(node, (child) => visit(child, inRow));
    };
    visit(expr, options.anyNesting === true);
  };

  const visit = (node: tsTypes.Node) => {
    if (isHtmlTag(ts, node)) {
      const text = templateText(ts, node);
      if (text.includes(HTML_COMMENT_OPEN))
        add("html-comment", node, "literal HTML comment inside an html template");
      for (const span of readSpans(ts, node)) {
        const e = unwrap(ts, span.expression);
        if (/(?:^|\s):[\w-]+\s*=\s*["']?$/.test(span.before)) {
          add(
            "colon-binding",
            e,
            '`:name` is not an Arrow 1.0.6 binding and writes an attribute literally called `:name`; use a whole-value binding such as disabled="${() => (off ? "" : false)}" or a `.name` property binding',
          );
        }
        if (span.partial) {
          add("partial-attribute", e, "expression is only part of an attribute value");
        }
        if (span.kind === "attr" && /^\.?innerhtml$/i.test(attrNameBefore(span.before))) {
          if (!ts.isStringLiteral(e) && !ts.isNoSubstitutionTemplateLiteral(e)) {
            add("raw-html", e, "innerHTML binding with a non-literal value", node);
          }
        }
        if (span.kind !== "event" && isFunctionNode(ts, e)) {
          checkNested(e);
        }
        if (span.kind !== "event" && ts.isConditionalExpression(e)) {
          const branches = [unwrap(ts, e.whenTrue), unwrap(ts, e.whenFalse)];
          const fnCount = branches.filter((branch) => isFunctionNode(ts, branch)).length;
          if (fnCount === 1) {
            add(
              "mixed-slot-kind",
              e,
              "slot is a function in one branch and a plain value in the other",
            );
          }
        }
      }
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      LIST_METHODS.has(node.expression.name.text) &&
      node.arguments[0]
    ) {
      for (const ret of rowReturns(ts, node.arguments[0])) checkRow(ret);
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      /^(innerHTML|outerHTML)$/.test(node.left.name.text) &&
      !ts.isStringLiteral(node.right) &&
      !ts.isNoSubstitutionTemplateLiteral(node.right)
    ) {
      add("raw-html", node, `${node.left.name.text} assigned a non-literal value`);
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "insertAdjacentHTML" &&
      !(node.arguments[1] && ts.isStringLiteral(node.arguments[1]))
    ) {
      add("raw-html", node, "insertAdjacentHTML with a non-literal value");
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      /^(add|remove|toggle|replace)$/.test(node.expression.name.text) &&
      ts.isPropertyAccessExpression(node.expression.expression) &&
      node.expression.expression.name.text === "classList" &&
      ts.isCallExpression(node.expression.expression.expression) &&
      ts.isPropertyAccessExpression(node.expression.expression.expression.expression) &&
      /^(querySelector|getElementById|closest)$/.test(
        node.expression.expression.expression.expression.name.text,
      )
    ) {
      add(
        "classlist-on-queried-node",
        node,
        "classList changed on a node found by selector; if a template binds its class, Arrow and this code fight over it",
      );
    }
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "reactive"
    ) {
      const typeArg = node.typeArguments?.[0];
      if (typeArg && DOM_TYPES.test(typeArg.getText(sf))) {
        add(
          "dom-in-reactive",
          node,
          "DOM type stored in reactive state (it is proxied and loses identity)",
        );
      }
    }
    ts.forEachChild(node, visit);
  };

  function checkRow(ret: tsTypes.Expression) {
    const keyed =
      ts.isCallExpression(ret) &&
      ts.isPropertyAccessExpression(ret.expression) &&
      ret.expression.name.text === "key";
    if (keyed || !isHtmlTag(ts, ret)) return;
    const text = templateText(ts, ret);
    const handlers = /\s@[a-zA-Z]+=/.test(text);
    if (handlers || ROW_STATE_TAGS.test(text)) {
      add(
        "unkeyed-stateful-row",
        ret,
        handlers
          ? "list row has event handlers but no .key(...)"
          : "list row holds form or disclosure state but has no .key(...)",
      );
    }
  }

  visit(sf);
  return findings;
}

function attrNameBefore(before: string): string {
  const m = /([.@:\w-]+)\s*=\s*["'][^"']*$/.exec(before);
  return m?.[1] ?? "";
}
