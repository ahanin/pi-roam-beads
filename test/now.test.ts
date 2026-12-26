// The Now page's rules: what needs a person, whose stream work belongs to, what is next, quiet and recent.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { Issue } from "../contract.ts";
import { nowOf, quietFor, type Stream } from "../now.ts";
import { indexOf } from "../tree.ts";

const NOW = Date.parse("2026-03-10T12:00:00Z");
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();

const issue = (id: string, more: Partial<Issue> = {}): Issue => ({
	id,
	title: id,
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
	ready: false,
	gate: null,
	created: ago(100),
	updated: ago(100),
	started: "",
	closed: "",
	due: "",
	comments: 0,
	childCount: 0,
	childDone: 0,
	...more,
});
const epic = (id: string, more: Partial<Issue> = {}) => issue(id, { type: "epic", ready: true, ...more });
const gate = (id: string, type: string, more: Partial<Issue> = {}) =>
	issue(id, { type: "gate", gate: { type, target: "", until: null }, ready: true, ...more });
const read = (...issues: Issue[]) => nowOf(indexOf(issues), issues, NOW);
const ids = (issues: readonly Issue[]) => issues.map((each) => each.id);
const epics = (streams: readonly Stream[]) => streams.map((each) => each.epic?.id ?? "");

it("puts what needs a person first: gates, then questions, by what they hold up and how long they wait", () => {
	const { needs, active } = read(
		issue("q-new", { human: true, created: ago(1) }),
		issue("q-old", { human: true, created: ago(9), status: "in_progress" }),
		issue("q-done", { human: true, status: "closed" }),
		gate("person", "human"),
		gate("check", "gh:pr"),
		issue("held", { blockers: ["person", "q-new"] }),
	);
	assert.deepEqual(
		needs.map(({ issue: { id }, holds }) => [id, holds]),
		[
			["person", 1],
			["q-new", 1],
			["q-old", 0],
		],
	);
	assert.deepEqual(active, [], "a question isn't work under way too");
});

it("gathers work under its nearest epic, the last changed stream first, and counts what is quiet", () => {
	const now = read(
		epic("big"),
		epic("small", { parent: "big" }),
		issue("task", { parent: "small" }),
		issue("sub", { parent: "task", status: "in_progress", updated: ago(1) }),
		epic("other"),
		issue("old", { parent: "other", status: "in_progress", updated: ago(30) }),
		epic("whole", { status: "in_progress", updated: ago(50) }),
		issue("alone", { status: "in_progress", updated: ago(0) }),
	);
	assert.deepEqual(epics(now.active), ["", "small", "other", "whole"]);
	assert.deepEqual(ids(now.active[1]!.working), ["sub"]);
	assert.deepEqual([now.inProgress, now.quiet], [4, 2]);
	assert.deepEqual(epics(now.others), ["big"]);
	assert.equal(quietFor(issue("x", { updated: ago(1.9) }), NOW), undefined);
});

it("offers work to start next, never an epic, a gate, or a parent whose children are open", () => {
	const { others } = read(
		epic("e"),
		issue("late", { parent: "e", ready: true, priority: 3 }),
		issue("soon", { parent: "e", ready: true, priority: 1 }),
		issue("blocked", { parent: "e", priority: 0 }),
		issue("parent", { parent: "e", ready: true, priority: 0 }),
		issue("child", { parent: "parent", ready: true, priority: 1 }),
		gate("g", "timer", { parent: "e", priority: 0 }),
	);
	assert.deepEqual(ids(others[0]!.next), ["child", "soon", "late"]);
});

it("lists other open epics once, the last touched first, and work in no epic only while it can start", () => {
	const now = read(
		epic("a"),
		epic("a.1", { parent: "a" }),
		issue("a.1.1", { parent: "a.1", updated: ago(3) }),
		epic("b", { updated: ago(9) }),
		epic("done", { status: "closed" }),
		issue("free", { ready: true }),
	);
	assert.deepEqual(epics(now.others), ["a", "b"]);
	assert.deepEqual(ids(now.loose!.next), ["free"]);
	assert.equal(read(epic("a"), issue("stuck")).loose, undefined);
});

it("tells what was finished and made since yesterday", () => {
	const { active } = read(
		epic("e"),
		issue("w", { parent: "e", status: "in_progress", created: ago(5) }),
		issue("done", { parent: "e", status: "closed", created: ago(5), closed: ago(2) }),
		issue("before", { parent: "e", status: "closed", closed: ago(30) }),
	);
	assert.deepEqual([ids(active[0]!.finished), ids(active[0]!.made)], [["done"], ["w"]]);
});
