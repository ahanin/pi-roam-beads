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
		list: async () => ({ issues, recentCut: false }),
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

it("sends a long list in pages, whose cursor holds through changes, and then what changed since the first", () => {
	const id = (n: number) => `p-${String(n).padStart(5, "0")}`;
	const all = Array.from({ length: 5200 }, (_, n) => issue(id(n)));
	const snapshot = { issues: all, recentCut: false, version: "1", history: [] };
	const first = answerOf(snapshot, undefined);
	assert.ok(first.kind === "issues" && first.next !== undefined);
	assert.equal(first.issues.length, LIST_PAGE);
	// Gone before the next page is asked for: what was sent, and what wasn't yet. One new, sorting first.
	const after = [issue("p-0", "New"), ...all.filter((each) => each.id !== id(0) && each.id !== id(2000))];
	const changed = { issues: after, recentCut: false, version: "2", history: [stepFrom("1", all, after)] };
	let held = first.issues;
	for (let next: string | undefined = first.next; next !== undefined; ) {
		const page = answerOf(changed, undefined, next);
		assert.ok(page.kind === "issues" && page.issues.length <= LIST_PAGE);
		held = [...held, ...page.issues];
		next = page.next;
	}
	const since = answerOf(changed, "1");
	assert.ok(since.kind === "changes");
	assert.deepEqual(
		applied(held, since)
			.map((each) => each.id)
			.sort(),
		after.map((each) => each.id).sort(),
	);
	// More than a page of changes is the list again.
	const edited = all.map((each) => issue(each.id, "Edited"));
	const bulk = { issues: edited, recentCut: false, version: "3", history: [stepFrom("1", all, edited)] };
	assert.equal(answerOf(bulk, "1").kind, "issues");
});

it("reads all pages for a pane, and what changed while it did", async () => {
	const id = (n: number) => `p-${String(n).padStart(5, "0")}`;
	const before = Array.from({ length: 2500 }, (_, n) => issue(id(n)));
	const later = [issue(id(0), "Edited"), ...before.slice(1)];
	let snapshot = { issues: before, recentCut: false, version: "1", history: [] as ReturnType<typeof stepFrom>[] };
	let calls = 0;
	const list = async (known: string | undefined, after?: string) => {
		// An edit between the first page and the second.
		if (++calls === 2)
			snapshot = { issues: later, recentCut: false, version: "2", history: [stepFrom("1", before, later)] };
		return answerOf(snapshot, known, after);
	};
	const held = (await readWith(list, undefined)) as Held;
	assert.deepEqual([held.version, held.issues.length, held.issues[0]?.title, calls], ["2", 2500, "Edited", 4]);
	assert.equal(await readWith(list, held), held);
});
