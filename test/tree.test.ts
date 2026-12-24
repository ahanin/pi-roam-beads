// The tree's rules, and bd's JSON as issues.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { Issue } from "../contract.ts";
import { parseList, parseShow } from "../parse.ts";
import { indexOf, inProgress, type Node, openAtFirst, openBlockers, pathOf, treeOf } from "../tree.ts";

const issue = (id: string, more: Partial<Issue> = {}): Issue => ({
	id,
	title: `Title ${id}`,
	status: "open",
	priority: 2,
	type: "task",
	assignee: "",
	parent: null,
	blockers: [],
	updated: "",
	started: "",
	...more,
});

/** Nodes as `id` or `id(children)`. */
const shape = (nodes: readonly Node[]): string =>
	nodes.map((node) => node.issue.id + (node.children.length > 0 ? `(${shape(node.children)})` : "")).join(" ");

const ISSUES = [
	issue("a"),
	issue("a.10", { parent: "a" }),
	issue("a.2", { parent: "a" }),
	issue("a.3", { parent: "a", status: "closed" }),
	issue("a.4", { parent: "a", status: "in_progress", started: "2026-01-01" }),
	issue("b", { status: "closed" }),
	issue("b.1", { parent: "b", priority: 0, blockers: ["a.2", "a.3", "gone"] }),
	issue("c", { status: "closed" }),
	issue("d", { parent: "gone" }),
];

it("nests children, orders them, and keeps a closed parent of an open child", () => {
	const index = indexOf(ISSUES);
	assert.equal(shape(treeOf(index, "open", "")), "a(a.4 a.2 a.10) d b(b.1)");
	assert.equal(shape(treeOf(index, "all", "")), "a(a.4 a.2 a.10 a.3) d b(b.1) c");
});

it("measures progress by the issues at the ends of the tree, all of them under a closed one", () => {
	const index = indexOf([
		issue("e"),
		issue("e.1", { parent: "e", status: "closed" }),
		issue("e.2", { parent: "e" }),
		issue("e.2.1", { parent: "e.2", status: "closed" }),
		issue("e.2.2", { parent: "e.2", status: "in_progress" }),
		issue("e.3", { parent: "e", status: "closed" }),
		issue("e.3.1", { parent: "e.3" }),
	]);
	const progress = (id: string) => {
		const { closed, total } = index.progressOf(index.byId.get(id)!);
		return `${closed}/${total}`;
	};
	assert.deepEqual(["e", "e.1", "e.2", "e.2.2", "e.3"].map(progress), ["3/4", "1/1", "1/2", "0/1", "1/1"]);
});

it("searches ids and titles, keeping the parents of what matches", () => {
	const index = indexOf(ISSUES);
	assert.equal(shape(treeOf(index, "open", "title A.10")), "a(a.10)");
	assert.equal(shape(treeOf(index, "open", "a.3")), "");
	assert.equal(shape(treeOf(index, "all", "a.3")), "a(a.3)");
});

it("lists what is in progress, with its path opened, and what blocks an issue now", () => {
	const index = indexOf(ISSUES);
	assert.deepEqual(
		inProgress([...ISSUES, issue("e", { status: "in_progress", started: "2026-02-01" })]).map((each) => each.id),
		["e", "a.4"],
	);
	assert.deepEqual([...openAtFirst(index, ISSUES)], ["a"]);
	assert.deepEqual(
		pathOf(index, index.byId.get("a.4")!).map((each) => each.id),
		["a"],
	);
	assert.deepEqual(
		openBlockers(index, index.byId.get("b.1")!).map((each) => each.id),
		["a.2"],
	);
});

it("draws every issue of a loop of parents once", () => {
	const index = indexOf([issue("x", { parent: "y" }), issue("y", { parent: "x" }), issue("z", { parent: "z" })]);
	const seen = shape(treeOf(index, "all", "")).match(/[xyz]/g);
	assert.deepEqual(seen?.sort(), ["x", "y", "z"]);
});

it("reads both shapes of bd's answer", () => {
	const row = {
		id: "a.1",
		title: "One",
		status: "in_progress",
		priority: 0,
		issue_type: "bug",
		dependencies: [
			{ issue_id: "a.1", depends_on_id: "a", type: "parent-child" },
			{ issue_id: "a.1", depends_on_id: "b", type: "blocks" },
			{ issue_id: "a.1", depends_on_id: "c", type: "relates-to" },
		],
	};
	const expected = issue("a.1", {
		title: "One",
		status: "in_progress",
		priority: 0,
		type: "bug",
		parent: "a",
		blockers: ["b"],
	});
	for (const json of [JSON.stringify([row]), JSON.stringify({ issues: [row], schema_version: 1 })])
		assert.deepEqual(parseList(json), { kind: "issues", issues: [expected], cut: false });
	assert.deepEqual(parseList("null").issues, []);
	assert.throws(() => parseList("nonsense"));
	assert.equal(parseShow("[]"), undefined);
	assert.equal(parseShow('[{"id":"a","notes":"n"}]')?.notes, "n");
});
