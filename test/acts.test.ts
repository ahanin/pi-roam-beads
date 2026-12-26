// Which actions an issue offers, as it stands.
import assert from "node:assert/strict";
import { it } from "node:test";
import { offerOf } from "../acts.ts";
import type { Issue } from "../contract.ts";
import { indexOf } from "../tree.ts";

const issue = (more: Partial<Issue> = {}): Issue => ({
	id: "a",
	title: "A",
	status: "open",
	category: more.status === "closed" ? "done" : more.status === "in_progress" ? "wip" : "active",
	priority: 2,
	type: "task",
	assignee: "",
	parent: null,
	blockers: [],
	links: [],
	labels: [],
	human: false,
	ready: true,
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
const first = (more: Partial<Issue>, ...others: Issue[]) => {
	const one = issue(more);
	const { first, more: rest } = offerOf(one, indexOf([one, ...others]), "Ann");
	assert.ok(first.length <= 2, "two at most");
	assert.equal(new Set([...first, ...rest]).size, first.length + rest.length, "each once");
	return first.join(" ");
};
const child = (status: string) => issue({ id: "a.1", parent: "a", status });

it("offers what fits the issue as it stands", () => {
	assert.equal(first({}), "claim comment");
	assert.equal(first({ assignee: "Ann" }), "claim comment");
	assert.equal(first({ assignee: "agent" }), "comment");
	assert.equal(first({ blockers: ["b"], ready: false }), "comment");
	assert.equal(first({ status: "in_progress", assignee: "Ann" }), "close comment");
	assert.equal(first({ status: "in_progress", assignee: "agent" }), "comment close");
	assert.equal(first({ status: "deferred", category: "frozen" }), "comeBack comment");
	assert.equal(first({ status: "closed", human: true }), "reopen");
	assert.equal(first({ human: true }), "answer");
	assert.equal(first({ type: "epic" }, child("open")), "comment");
	assert.equal(first({ type: "epic" }, child("closed")), "close comment");
	assert.equal(first({ gate: { type: "human", target: "", until: null } }), "approve");
	assert.equal(first({ gate: { type: "gh:pr", target: "1", until: null } }), "");
});
