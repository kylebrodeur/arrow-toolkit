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
export declare function resolveTypeScript(fromFile: string): TypeScriptModule;
export type ArrowRule = "nested-binding-in-list" | "unkeyed-stateful-row" | "mixed-slot-kind" | "partial-attribute" | "html-comment" | "raw-html" | "dom-in-reactive" | "classlist-on-queried-node" | "colon-binding";
export interface ArrowFinding {
    rule: ArrowRule;
    line: number;
    message: string;
}
export declare function scanArrowSource(fileName: string, source: string, options?: {
    anyNesting?: boolean;
}): ArrowFinding[];
export {};
