// What a pane is sent after a change: only what differs from the version it has, and everything where that can't be told.
import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { Issue, IssuesRead } from "../contract.ts";
import { answerOf, applied, type Held, HISTORY_MAX, heldAfter } from "../delta.ts";
import { Reader, type Source } from "../reader.ts";

const issue = (id: string, title = id) => ({ id, title }) as Issue;

it("sends what changed since the version a pane has, and applies to the same issues", async () => {
	const rest = ["f", "g", "h", "i"].map((id) => issue(id));
	let issues = [issue("a"), issue("b"), issue("c"), issue("d"), ...rest];
	let commit = 0;
	let now = 0;
	// Every look is after the one before.
	const reader = new Reader(() => ++now);
	const source: Source = {
		machine: "m",
		folder: "/a",
		database: async () => "/a/db",
		state: async () => `${commit}`,
		list: async () => ({ issues, total: issues.length, recentCut: false, attentionCut: false }),
	};
	const look = async () => {
		commit++;
		return (await reader.read(source, false, context))!.snapshot;
	};
	let held: readonly Issue[] = [];
	let version: string | undefined;
	/** A pane's look: what it is sent, which it applies. */
	const take = async (): Promise<IssuesRead> => {
		const answer = answerOf(await look(), version);
		if (answer.kind === "issues") held = answer.issues;
		if (answer.kind === "changes") held = applied(held, answer);
		if (answer.kind === "issues" || answer.kind === "changes") version = answer.version;
		return answer;
	};

	assert.equal((await take()).kind, "issues");
	assert.equal((await take()).kind, "same");

	// Two changes a pane didn't see: an edit, then one gone and one made.
	issues = [issue("a", "Edited"), issue("b"), issue("c"), issue("d"), ...rest];
	await look();
	issues = [issue("a", "Edited"), issue("c"), issue("d"), ...rest, issue("e")];
	const answer = await take();
	assert.ok(answer.kind === "changes");
	assert.deepEqual(answer.changed, [issue("a", "Edited"), issue("e")]);
	assert.deepEqual(answer.removed, ["b"]);
	assert.deepEqual(held, issues);

	// Too far behind, or a version from before a restart.
	for (let i = 0; i <= HISTORY_MAX; i++) {
		issues = [issue("a", `Title ${i}`), ...issues.slice(1)];
		await look();
	}
	assert.equal((await take()).kind, "issues");
	assert.deepEqual(held, issues);
	assert.equal(answerOf(await look(), "unknown").kind, "issues");
});

it("keeps a pane's list with each answer, and what says how much of the active set it holds", () => {
	const snapshot = { issues: [issue("a")], total: 900, next: "c", recentCut: false, attentionCut: false };
	const first = heldAfter(undefined, answerOf({ ...snapshot, version: "1", history: [] }, undefined)) as Held;
	assert.deepEqual([first.total, first.next, first.issues.length], [900, "c", 1]);
	assert.equal(heldAfter(first, { kind: "same" }), first);
	const second = heldAfter(first, {
		kind: "changes",
		version: "2",
		base: "1",
		changed: [issue("b")],
		removed: [],
		total: 901,
		recentCut: false,
		attentionCut: true,
	}) as Held;
	assert.deepEqual([second.total, second.next, second.issues.length, second.attentionCut], [901, undefined, 2, true]);
	assert.deepEqual(heldAfter(first, { kind: "none" }), { kind: "none" });
});
