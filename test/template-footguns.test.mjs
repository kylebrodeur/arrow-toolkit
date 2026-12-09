import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

/**
 * Arrow v1.0.6 footgun guards. Arrow parses html`` templates by treating HTML
 * comments as expression-slot markers, so a *literal* HTML comment inside a
 * template inflates the slot count and throws "Invalid HTML position" at
 * render. Every module under src/ is an Arrow component module, so no literal
 * HTML comment should appear in any of them. (Use JS // comments instead.)
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The roots to scan.
 *
 * The toolkit scans ITSELF by default, so the guard is known to be clean
 * against the code that ships it. A host repo that vendors this test
 * points it at its own roots by setting ARROW_SCAN_ROOTS, comma separated.
 * The default for a host repo is `src,tools,stories`, which is the layout
 * every Arrow repo in this workspace has.
 */
const SCAN_ROOTS = (process.env.ARROW_SCAN_ROOTS ?? "guard,scripts")
	.split(",")
	.map((entry) => entry.trim())
	.filter(Boolean)
	.map((entry) => path.resolve(root, entry));

const storiesDir = path.resolve(root, process.env.ARROW_STORIES_DIR ?? "stories");

function tsFiles(dir) {
	if (!fs.existsSync(dir)) return [];
	const out = [];
	for (const name of fs.readdirSync(dir)) {
		const full = path.join(dir, name);
		const stat = fs.statSync(full);
		if (stat.isDirectory()) out.push(...tsFiles(full));
		else if (name.endsWith(".ts")) out.push(full);
	}
	return out;
}

const allTemplateDirs = SCAN_ROOTS;

test("no literal HTML comments in Arrow template modules", () => {
	const offenders = allTemplateDirs
		.flatMap(tsFiles)
		.filter((file) => fs.readFileSync(file, "utf8").includes("<!--"));
	assert.deepEqual(
		offenders.map((f) => path.relative(root, f)),
		[],
		"HTML comments break Arrow templates - use JS // comments instead (<!-- --> inflates expression slot count)"
	);
});

/**
 * Footgun #3 (type-level): an Arrow `@event` handler must type its parameter as
 * `Event`, not a narrowed subtype like `MouseEvent`. Parameter contravariance
 * makes `(e: MouseEvent) => void` fail to assign to Arrow's ArrowExpression
 * (TS2345). `tsc` catches this, but this guard flags the common *inline* form
 * with a clearer message. Fix: type the param `Event` and narrow inside.
 */
const NARROWED_INLINE_HANDLER =
	/@[\w-]+="\$\{\s*(?:async\s*)?\(?[^)]*:\s*(?:Mouse|Keyboard|Pointer|Input|Focus|Touch|Wheel|Drag|Clipboard|Submit|Composition|Animation|Transition|UI)Event\b/;

test("inline @event handlers type the param as Event, not a narrowed subtype", () => {
	const offenders = allTemplateDirs.flatMap(tsFiles).filter((file) =>
		NARROWED_INLINE_HANDLER.test(fs.readFileSync(file, "utf8"))
	);
	assert.deepEqual(
		offenders.map((f) => path.relative(root, f)),
		[],
		"Arrow @event handlers must use (e: Event), not a narrowed subtype (e.g. MouseEvent); narrow inside the handler instead"
	);
});

/**
 * Footgun #4 (type-level): `as unknown as ArrowTemplate` or
 * `as unknown as ArrowExpression` double-cast. This silences TypeScript but
 * Arrow.js 1.x does NOT support raw Node insertion in template expressions -
 * it falls through to createTextNode(String(value)), rendering "[object HTMLDivElement]".
 * Use queueMicrotask to mount imperative widgets (mount the widget in a microtask instead).
 */
test("no `as unknown as Arrow*` double-cast", () => {
	const offenders = allTemplateDirs.flatMap(tsFiles).filter((file) =>
		/as unknown as Arrow(?:Template|Expression)/.test(fs.readFileSync(file, "utf8"))
	);
	assert.deepEqual(
		offenders.map((f) => path.relative(root, f)),
		[],
		"`as unknown as ArrowTemplate/ArrowExpression` renders as [object Object] - use queueMicrotask to mount imperative widgets instead (mount the widget in a microtask instead)"
	);
});

/**
 * Footgun #5 (data): story variant render functions must not call Date.now().
 * Story variants must be deterministic - static mock data only. Agents often
 * inject Date.now() thinking it's fine for timestamps; it isn't: the viewer
 * shows a different value on every render and differs from what was tested.
 */
function storiesFiles(dir) {
	if (!fs.existsSync(dir)) return [];
	const out = [];
	for (const name of fs.readdirSync(dir)) {
		const full = path.join(dir, name);
		const stat = fs.statSync(full);
		if (stat.isDirectory()) out.push(...storiesFiles(full));
		else if (name.endsWith(".stories.ts")) out.push(full);
	}
	return out;
}

test("story variants must not call Date.now()", () => {
	const offenders = storiesFiles(storiesDir).filter((file) =>
		fs.readFileSync(file, "utf8").includes("Date.now()")
	);
	assert.deepEqual(
		offenders.map((f) => path.relative(storiesDir, f)),
		[],
		"Story variants must not call Date.now() - use static mock data from mock-data.ts instead"
	);
});

/**
 * Footgun #6 (story metadata): status must be "live" or "draft" if set.
 * An unknown status silently causes the badge to be omitted, making the
 * story appear as a draft without explanation.
 */
const VALID_STATUS = new Set(["live", "draft"]);

test("story status field must be 'live', 'draft', or absent", () => {
	const offenders = [];
	for (const file of storiesFiles(storiesDir)) {
		const src = fs.readFileSync(file, "utf8");
		// Match status: "something" - catch values other than live/draft
		const match = src.match(/\bstatus:\s*["']([^"']+)["']/);
		if (match && !VALID_STATUS.has(match[1])) {
			offenders.push(`${path.relative(storiesDir, file)}: status "${match[1]}"`);
		}
	}
	assert.deepEqual(
		offenders,
		[],
		`Story status must be "live" or "draft" (or omitted). Invalid:\n${offenders.join("\n")}`
	);
});
