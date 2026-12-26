// An issue's relations from both sides, and which a person may take away or make.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { Issue } from "../contract.ts";
import { candidates, relateTo, relationsOf } from "../relations.ts";
import { indexOf } from "../tree.ts";

const issue = (id: string, more: Partial<Issue> = {}): Issue => ({
	id,
	title: `Title ${id}`,
	status: "open",
	category: "active",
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
	childDone: 0,
	...more,
});

it("reads relations from both sides, each once, and what blocks through the parent as not its own", () => {
	const issues = [
		issue("e", { blockers: ["x"], links: [{ to: "x", type: "blocks" }] }),
		issue("a", {
			parent: "e",
			blockers: ["e", "external:shop:pay"],
			links: [
				{ to: "external:shop:pay", type: "blocks" },
				{ to: "done", type: "blocks" },
				{ to: "r", type: "relates-to" },
				{ to: "f", type: "discovered-from" },
				{ to: "x", type: "tracks" },
			],
		}),
		issue("r", { links: [{ to: "a", type: "relates-to" }] }),
		issue("dup", { links: [{ to: "a", type: "duplicates" }] }),
		issue("w", { links: [{ to: "a", type: "waits-for" }] }),
		issue("x"),
		issue("f"),
		issue("done", { category: "done", status: "closed" }),
	];
	const index = indexOf(issues);
	const read = relationsOf(index, index.byId.get("a")!);
	assert.deepEqual(
		read.map(([relation, others]) => [relation, others.map((each) => each.id).join(" ")]),
		[
			["partOf", "e"],
			["blockedBy", "e external:shop:pay done"],
			["blocks", "w"],
			["foundDuring", "f"],
			["duplicates", "dup"],
			["related", "r x"],
		],
	);
	const blockedBy = read[1]![1];
	assert.equal(blockedBy[0]!.remove, undefined, "the parent's blocker is changed at the parent");
	assert.deepEqual(blockedBy[2]!.remove, { kind: "remove", from: "a", to: "done", type: "blocks" });
	assert.deepEqual(read[2]![1][0]!.remove, { kind: "remove", from: "w", to: "a", type: "waits-for" });
});

it("makes a relation in bd's direction", () => {
	const [a, b] = [issue("a", { parent: "p" }), issue("b")];
	assert.deepEqual(relateTo(a, "blockedBy", b), { kind: "add", from: "a", to: "b", type: "blocks" });
	assert.deepEqual(relateTo(a, "blocks", b), { kind: "add", from: "b", to: "a", type: "blocks" });
	assert.deepEqual(relateTo(a, "partOf", b), { kind: "move", id: "a", was: "p", to: "b" });
});

it("finds issues to relate to: by words or id, open ones first, never itself, what is under it, or a gate", () => {
	const index = indexOf([
		issue("t-1", { title: "Pay page" }),
		issue("t-1.1", { title: "Pay button", parent: "t-1" }),
		issue("t-2", { title: "Pay later", category: "done" }),
		issue("t-3", { title: "Pay now" }),
		issue("g", { title: "Pay gate", gate: { type: "human", target: "", until: null } }),
	]);
	const find = (search: string) => candidates(index, index.byId.get("t-1")!, search, 9).map((each) => each.id);
	assert.deepEqual(find("PAY"), ["t-3", "t-2"]);
	assert.deepEqual(find("t-2"), ["t-2"]);
	assert.deepEqual(find(" "), []);
});
