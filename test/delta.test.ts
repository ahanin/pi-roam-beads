// What a pane is sent after a change: only what differs from the version it has, and everything where that can't be told.
import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { type Issue, type IssuesRead, LIST_PAGE } from "../contract.ts";
import { answerOf, applied, type Held, HISTORY_MAX, readWith, stepFrom } from "../delta.ts";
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
		list: async () => ({ issues, total: issues.length, complete: true, recentCut: false, attentionCut: false }),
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

it("reads all pages of a long list for a pane, and what changed while it did", async () => {
	const id = (n: number) => `p-${String(n).padStart(5, "0")}`;
	const before = Array.from({ length: 5200 }, (_, n) => issue(id(n)));
	// Between the first page and the second: an edit to what was sent, one gone that wasn't yet, and one new.
	const later = [issue("p-0"), issue(id(0), "Edited"), ...before.slice(1).filter((each) => each.id !== id(4000))];
	const whole = { total: 5200, complete: true, recentCut: false, attentionCut: false };
	let snapshot = { ...whole, issues: before, version: "1", history: [] as ReturnType<typeof stepFrom>[] };
	let calls = 0;
	const list = async (known: string | undefined, after?: string) => {
		if (++calls === 2) snapshot = { ...whole, issues: later, version: "2", history: [stepFrom("1", before, later)] };
		const answer = answerOf(snapshot, known, after);
		assert.ok(answer.kind !== "issues" || answer.issues.length <= LIST_PAGE, "a bounded page");
		return answer;
	};
	const held = (await readWith(list, undefined)) as Held;
	assert.equal(held.version, "2");
	assert.deepEqual(held.issues.map((each) => each.id).sort(), later.map((each) => each.id).sort());
	assert.equal(held.issues.find((each) => each.id === id(0))?.title, "Edited");
	assert.equal(await readWith(list, held), held);
	// More changed than a page holds: the list again, in pages.
	const edited = later.map((each) => issue(each.id, "Again"));
	snapshot = { ...whole, issues: edited, version: "3", history: [stepFrom("2", later, edited)] };
	const again = (await readWith(list, held)) as Held;
	assert.equal(again.issues.filter((each) => each.title === "Again").length, 5200);
});
