// The tree's rules, and bd's JSON as issues.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { Category, Issue } from "../contract.ts";
import { EVERYTHING_OPEN, findIn } from "../filter.ts";
import { parseBlocked, parseList, parseShow, parseStatuses, type Standing } from "../parse.ts";
import { blockersOf, type Index, indexOf, inProgress, type Node, openAtFirst, pathOf } from "../tree.ts";

const CATEGORIES: Record<string, Category> = { closed: "done", in_progress: "wip", blocked: "wip", deferred: "frozen" };

const issue = (id: string, more: Partial<Issue> = {}): Issue => ({
	id,
	title: `Title ${id}`,
	status: "open",
	priority: 2,
	type: "task",
	assignee: "",
	category: CATEGORIES[more.status ?? ""] ?? "active",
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
	childDone: 0,
	...more,
});

/** Nodes as `id` or `id(children)`. */
const shape = (nodes: readonly Node[]): string =>
	nodes.map((node) => node.issue.id + (node.children.length > 0 ? `(${shape(node.children)})` : "")).join(" ");

/** The tree a view and words leave. */
const treeFor = (index: Index, view: "open" | "all", words: string) => {
	const found = findIn(index, [...index.byId.values()], { ...EVERYTHING_OPEN, view, words }, new Set());
	return found.kind === "tree" ? found.nodes : [];
};

const ISSUES = [
	issue("a"),
	issue("a.10", { parent: "a" }),
	issue("a.2", { parent: "a" }),
	issue("a.3", { parent: "a", status: "closed" }),
	issue("a.4", { parent: "a", status: "in_progress", started: "2026-01-01" }),
	issue("b", { status: "closed" }),
	issue("b.1", { parent: "b", priority: 0, blockers: ["a.2", "external:shop:pay"] }),
	issue("c", { status: "closed" }),
	issue("d", { parent: "gone" }),
];

it("nests children, orders them, and keeps a closed parent of an open child", () => {
	const index = indexOf(ISSUES);
	assert.equal(shape(treeFor(index, "open", "")), "a(a.4 a.2 a.10) d b(b.1)");
	assert.equal(shape(treeFor(index, "all", "")), "a(a.4 a.2 a.10 a.3) d b(b.1) c");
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

it("counts the closed children that aren't loaded, a closed child as one, and says where it can't know", () => {
	const index = indexOf([
		issue("e", { type: "epic", childCount: 5, childDone: 4 }),
		issue("e.1", { parent: "e", type: "epic", status: "closed" }),
		issue("e.1.1", { parent: "e.1", status: "closed" }),
		issue("e.1.2", { parent: "e.1", status: "closed" }),
		issue("e.2", { parent: "e" }),
		issue("f", { type: "epic", childCount: 3, childDone: 3 }),
		issue("t"),
		issue("t.1", { parent: "t" }),
	]);
	const progress = (id: string) => {
		const { closed, total, partial } = index.progressOf(index.byId.get(id)!);
		return `${closed}/${total}${partial ? "+" : ""}`;
	};
	assert.deepEqual(["e", "f", "t", "t.1"].map(progress), ["4/5", "3/3", "0/1+", "0/1"]);
});

it("searches ids and titles, keeping the parents of what matches", () => {
	const index = indexOf(ISSUES);
	assert.equal(shape(treeFor(index, "open", "title A.10")), "a(a.10)");
	assert.equal(shape(treeFor(index, "open", "a.3")), "");
	assert.equal(shape(treeFor(index, "all", "a.3")), "a(a.3)");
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
	const { here, elsewhere } = blockersOf(index, index.byId.get("b.1")!);
	assert.deepEqual([here.map((each) => each.id), elsewhere], [["a.2"], ["external:shop:pay"]]);
});

it("goes by what a status counts as, a project's own too; a blocked status is not work under way", () => {
	const issues = [
		issue("r", { status: "review", category: "wip" }),
		issue("s", { status: "shipped", category: "done" }),
		issue("t", { status: "blocked" }),
	];
	assert.deepEqual(
		inProgress(issues).map((each) => each.id),
		["r"],
	);
	assert.equal(shape(treeFor(indexOf(issues), "open", "")), "r t");
});

it("draws every issue of a loop of parents once", () => {
	const index = indexOf([issue("x", { parent: "y" }), issue("y", { parent: "x" }), issue("z", { parent: "z" })]);
	const seen = shape(treeFor(index, "all", "")).match(/[xyz]/g);
	assert.deepEqual(seen?.sort(), ["x", "y", "z"]);
});

it("reads both shapes of bd's answer, and how bd says each issue stands", () => {
	const row = {
		id: "a.1",
		title: "One",
		status: "in_progress",
		priority: 0,
		issue_type: "bug",
		dependencies: [
			{ issue_id: "a.1", depends_on_id: "a", type: "parent-child" },
			{ issue_id: "a.1", depends_on_id: "c", type: "blocks" },
		],
	};
	const gate = { id: "g", issue_type: "gate", await_type: "timer", created_at: "2026-01-01T00:00:00Z", timeout: 60e9 };
	const standing: Standing = {
		blockers: parseBlocked('[{"id":"a.1","blocked_by":["b"]}]'),
		ready: new Set(["g"]),
		categories: parseStatuses(
			'{"built_in_statuses":[{"name":"in_progress","category":"wip"}],"custom_statuses":[{"name":"odd","category":"new"}]}',
		),
	};
	assert.equal(standing.categories.get("odd"), "active", "a category bd adds later");
	const one = issue("a.1", {
		title: "One",
		status: "in_progress",
		priority: 0,
		type: "bug",
		parent: "a",
		blockers: ["b"],
		links: [{ to: "c", type: "blocks" }],
	});
	for (const json of [JSON.stringify([row, gate]), JSON.stringify({ issues: [row, gate], schema_version: 1 })]) {
		const { issues } = parseList(json, standing);
		assert.deepEqual(issues[0], one);
		assert.equal(issues[1]?.ready, true);
		assert.deepEqual(issues[1]?.gate, { type: "timer", target: "", until: Date.parse("2026-01-01T00:01:00Z") });
	}
	assert.deepEqual(parseList("null", standing).issues, []);
	assert.throws(() => parseList("nonsense", standing));
	assert.equal(parseShow("[]"), undefined);
	assert.equal(parseShow('[{"id":"a","notes":"n"}]')?.notes, "n");
});
