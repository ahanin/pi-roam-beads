// Finding: views, fields and words together, and the question put to bd.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { Filter, Issue } from "../contract.ts";
import { choicesOf, EVERYTHING_OPEN, findIn, narrows, queryOf, wordsInTexts } from "../filter.ts";
import { orderBefore } from "../order.ts";
import { indexOf, type Node } from "../tree.ts";

const issue = (id: string, more: Partial<Issue> = {}): Issue => ({
	id,
	title: `Title ${id}`,
	status: more.closed === undefined ? "open" : "closed",
	category: more.closed === undefined ? "active" : "done",
	priority: 2,
	type: "task",
	assignee: "",
	parent: null,
	blockers: [],
	links: [],
	labels: [],
	human: false,
	ready: false,
	gate: null,
	created: "",
	updated: "",
	started: "",
	closed: "",
	due: "",
	comments: 0,
	childCount: 0,
	...more,
});

const ISSUES = [
	issue("e", { type: "epic", ready: true }),
	issue("e.1", { parent: "e", ready: true, priority: 3, labels: ["ui"], assignee: "Ann", due: "2026-03-02" }),
	issue("e.2", { parent: "e", ready: true, priority: 1, type: "bug", due: "2026-03-01" }),
	issue("e.3", { parent: "e", blockers: ["e.2"], labels: ["ui"] }),
	issue("old", { closed: "2026-01-01", labels: ["ui"], due: "2026-01-01" }),
	issue("new", { closed: "2026-02-01" }),
];
const flat = (nodes: readonly Node[]): string[] => nodes.flatMap((node) => [node.issue.id, ...flat(node.children)]);
const find = (part: Partial<Filter>, inTexts: string[] = []) => {
	const found = findIn(indexOf(ISSUES), ISSUES, { ...EVERYTHING_OPEN, ...part }, new Set(inTexts));
	return [found.count, (found.kind === "tree" ? flat(found.nodes) : found.issues.map((each) => each.id)).join(" ")];
};

it("lays each view out in its own order", () => {
	assert.deepEqual(find({ view: "ready" }), [2, "e.2 e.1"]);
	assert.deepEqual(find({ view: "blocked" }), [1, "e.3"]);
	assert.deepEqual(find({ view: "due" }), [2, "e.2 e.1"]);
	assert.deepEqual(find({ view: "closed" }), [2, "new old"]);
	assert.deepEqual(find({}), [4, "e e.2 e.3 e.1"]);
});

it("narrows by every field and word given, and counts what matches, not the parents kept above it", () => {
	assert.deepEqual(find({ label: "ui" }), [2, "e e.3 e.1"]);
	assert.deepEqual(find({ label: "ui", view: "all" }), [3, "e e.3 e.1 old"]);
	assert.deepEqual(find({ label: "ui", assignee: "Ann", priority: "3" }), [1, "e e.1"]);
	assert.deepEqual(find({ type: "bug", words: "title E.2" }), [1, "e e.2"]);
	assert.deepEqual(find({ words: "heron" }), [0, ""]);
	assert.deepEqual(find({ words: "heron" }, ["e.1", "old"]), [1, "e e.1"], "in its texts, as bd says");
	assert.deepEqual(find({ words: "heron .1" }, ["e.1", "e.2"]), [1, "e e.1"], "a short word in the title or id alone");
	assert.equal(narrows({ ...EVERYTHING_OPEN, view: "ready", words: " " }), false);
	assert.deepEqual(choicesOf(ISSUES).label, ["ui"]);
	assert.deepEqual(choicesOf(ISSUES).assignee, ["Ann"]);
});

it("asks bd only for words long enough, and quotes them", () => {
	assert.deepEqual(wordsInTexts("  the heron "), ["the", "heron"]);
	assert.deepEqual(wordsInTexts("a heron"), ["heron"]);
	assert.deepEqual(wordsInTexts("a"), []);
	assert.equal(queryOf(['a"\\']), String.raw`(title="a\"\\" OR description="a\"\\" OR notes="a\"\\")`);
});

it("orders the work before an issue in steps, marks the longest chain, and ends in a circle", () => {
	const chain = [
		issue("goal", { blockers: ["b", "x", "done"] }),
		issue("b", { blockers: ["a"] }),
		issue("a", { parent: "p", blockers: ["p"] }),
		issue("p", { type: "epic", blockers: ["root"] }),
		issue("root"),
		issue("x"),
		issue("done", { closed: "2026-01-01" }),
	];
	const read = (issues: Issue[], id: string) => {
		const index = indexOf(issues);
		const { steps, longest } = orderBefore(index, index.byId.get(id)!);
		return [steps.map((step) => step.map((each) => each.id).sort()), [...longest].sort()];
	};
	assert.deepEqual(read(chain, "goal"), [
		[["root", "x"], ["a"], ["b"]],
		["a", "b", "root"],
	]);
	assert.deepEqual(read(chain, "root"), [[], []]);
	const circle = [issue("one", { blockers: ["two"] }), issue("two", { blockers: ["one"] })];
	assert.equal(read(circle, "one")[0]!.length > 0, true);
});
