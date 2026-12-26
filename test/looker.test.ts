// Looks never overlap and none is given up; and a person's changes show until a read has them.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { Issue, IssueTexts } from "../contract.ts";
import { Looker, Turns } from "../looker.ts";
import { after, before, type Patch, patched, patchedTexts } from "../patches.ts";

it("lets a slow look end, whatever is asked meanwhile, and takes one more for all who asked", async () => {
	const looks: boolean[] = [];
	const ends: (() => void)[] = [];
	const looker = new Looker((fresh) => {
		looks.push(fresh);
		return new Promise<void>((resolve) => ends.push(resolve));
	});
	const end = async () => {
		ends.shift()!();
		await new Promise((resolve) => setImmediate(resolve));
	};
	looker.tick();
	for (let count = 0; count < 5; count++) looker.tick();
	assert.deepEqual(looks, [false], "the clock starts none beside it");
	await end();
	assert.deepEqual(looks, [false], "and queues none");
	looker.ask();
	looker.ask(true);
	looker.ask();
	await end();
	assert.deepEqual(looks, [false, false, true], "one more, reading everything as one of them asked");
	await end();
	looker.tick();
	assert.equal(looks.length, 4);
});

const issue = (id: string, more: Partial<Issue> = {}) =>
	({
		id,
		title: id,
		status: "open",
		category: "active",
		assignee: "",
		priority: 2,
		ready: true,
		comments: 0,
		childCount: 0,
		...more,
	}) as Issue;

it("shows a change until a read that began after it", () => {
	const issues = [issue("a"), issue("b")];
	const patch = (at: number, id: string, change: Patch["change"]): Patch => ({ at, id, change });
	const claimed = patch(10, "a", { kind: "changed", part: after(issues[0]!, { kind: "claim" }, "Ann") });
	const read = (patches: Patch[], at: number) =>
		patched(issues, patches, at).map(({ id, status, assignee }) => [id, status, assignee].join(" ").trim());
	assert.deepEqual(read([claimed], 9), ["a in_progress Ann", "b open"], "the read under way began before it");
	assert.deepEqual(read([claimed], 11), ["a open", "b open"], "a later read has the last word");
	const made = patch(10, "c", { kind: "made", issue: issue("c") });
	assert.deepEqual(read([made, patch(12, "c", { kind: "gone" })], 9), ["a open", "b open"]);
	assert.deepEqual(read([patch(10, "gone", { kind: "changed", part: { title: "x" } })], 9), ["a open", "b open"]);
	assert.equal(patched(issues, [], 0), issues);
	const undone = { status: "open", assignee: "", priority: 2 } as Parameters<typeof before>[1];
	const back = patch(12, "a", { kind: "changed", part: before(issues[0]!, undone) });
	assert.deepEqual(read([claimed, back], 9), ["a open", "b open"]);
	const texts = { description: "old", notes: "n" } as IssueTexts;
	const edited = patch(10, "a", { kind: "changed", part: {}, texts: { description: "new" } });
	assert.equal(patchedTexts(texts, "a", [edited], 9).description, "new");
	assert.equal(patchedTexts(texts, "b", [edited], 9).description, "old");
	assert.equal(patchedTexts(texts, "a", [edited], 11).description, "old");
});

it("holds no look back for the reads that follow looks, and has those wait for it", async () => {
	const turns = new Turns();
	const said: string[] = [];
	const slow = Promise.withResolvers<void>();
	turns.take(async () => {
		said.push("history");
		await slow.promise;
	});
	turns.take(async () => void said.push("relations"));
	await new Promise((resolve) => setTimeout(resolve, 5));
	const look = Promise.withResolvers<void>();
	turns.first(async () => {
		said.push("look");
		await look.promise;
	});
	assert.deepEqual(said, ["history", "look"]);
	slow.resolve();
	await new Promise((resolve) => setTimeout(resolve, 50));
	assert.deepEqual(said, ["history", "look"], "the look still runs");
	look.resolve();
	await new Promise((resolve) => setTimeout(resolve, 200));
	assert.deepEqual(said, ["history", "look", "relations"]);
});
