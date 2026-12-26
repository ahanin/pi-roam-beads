// The reader: when it reads the list again, and that panes on one database share a read.
import assert from "node:assert/strict";
import { beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { FULL_MS, type Listed, Reader, type Source } from "../reader.ts";

let now = 0;
let commit: string | undefined;
let title = "";
let lists = 0;
let looks = 0;
/** What each list read was given of the one before. */
let given: (Listed | undefined)[] = [];
let reader: Reader;
beforeEach(() => {
	now = 1_000;
	commit = "c1";
	title = "One";
	lists = 0;
	looks = 0;
	given = [];
	reader = new Reader(() => now);
});

const source = (folder = "/a", database: string | undefined = "/a/db"): Source => ({
	machine: "m",
	folder,
	database: async () => database,
	state: async () => {
		looks++;
		return commit;
	},
	list: async (_context, had) => {
		lists++;
		given.push(had);
		return {
			issues: [
				{
					id: "x",
					title,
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
					ready: true,
					gate: null,
					created: "",
					updated: "",
					started: "",
					closed: "",
					due: "",
					comments: 0,
					childCount: 0,
					childDone: 0,
				},
			],
			total: 1,
			complete: true,
			recentCut: false,
			attentionCut: false,
		};
	},
});

const snapshotOf = async (look: ReturnType<Reader["read"]>) => (await look)?.snapshot;

const read = (from = source(), fresh = false) => {
	now += 1_000;
	return snapshotOf(reader.read(from, fresh, context));
};

it("reads the list again only after a change, on a wish, or after a while", async () => {
	const first = await read();
	assert.equal((await read())?.version, first?.version);
	assert.deepEqual([lists, looks], [1, 2], "no change: a look, no list");
	commit = "c2";
	title = "Two";
	const second = await read();
	assert.notEqual(second?.version, first?.version);
	assert.equal(second?.issues[0]?.title, "Two");
	await read(source(), true);
	assert.equal(lists, 3, "a person's Refresh");
	now += FULL_MS;
	await read();
	assert.equal(lists, 4, "a while later, for changes bd hasn't committed");
});

it("keeps the version while the issues are the same, and reads each time where bd names no commit", async () => {
	const first = await read();
	commit = "c2";
	assert.equal((await read())?.version, first?.version);
	commit = undefined;
	await read();
	await read();
	assert.equal(lists, 4);
});

it("shares one read among panes that ask at once, from two folders of one database too", async () => {
	const ask = (folder: string) => snapshotOf(reader.read(source(folder), false, context));
	const asked = [ask("/a"), ask("/a/sub"), ask("/worktree")];
	const answers = await Promise.all(asked);
	assert.equal(lists, 1);
	assert.equal(new Set(answers.map((each) => each?.version)).size, 1);
});

it("goes on after a failed look, and finds a database made since", async () => {
	const failing = { ...source(), list: () => Promise.reject(new Error("locked")) };
	const [bad, good] = await Promise.allSettled([reader.read(failing, false, context), read()]);
	assert.deepEqual([bad.status, good.status], ["rejected", "fulfilled"]);
	const none = { ...source("/b"), database: async () => undefined };
	assert.equal(await read(none), undefined);
	assert.ok(await read(source("/b", "/b/db")));
});

it("reads on from the list before, also on a wish and after a while", async () => {
	await read();
	commit = "c2";
	title = "Two";
	await read();
	await read(source(), true);
	now += FULL_MS;
	await read();
	assert.deepEqual(
		given.map((had) => had === undefined),
		[true, false, false, false],
	);
});

it("reads the database whole once after a change, never for the same state, and again if a change overtakes it", async () => {
	reader = new Reader(
		() => now,
		async () => {},
	);
	let reads = 0;
	let meanwhile: Promise<unknown> | undefined;
	const told: string[] = [];
	const following: Source = {
		...source(),
		published: (version) => told.push(version),
		complete: async (held, between) => {
			reads++;
			if (reads === 2) {
				// A change while the database is read: its look goes first, and what was read is given up.
				commit = "c3";
				meanwhile = read(following);
				await between();
			}
			return { ...held, total: 10 + reads };
		},
	};
	await read(following);
	await reader.idle();
	const first = await read(following);
	await reader.idle();
	assert.deepEqual([reads, first?.total], [1, 11], "the same state has nothing read again");
	commit = "c2";
	title = "Two";
	await read(following);
	await reader.idle();
	await meanwhile;
	const after = await read(following);
	assert.deepEqual([reads, after?.total], [3, 13]);
	assert.equal(told.at(-1), after?.version);
});
