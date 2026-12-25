// The server's live state: work goes on without its caller, is told to every page of the project, and leaves an outcome.
import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT, invalid, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { Live, Synced } from "../contract.ts";
import { Busy, NOTHING_KNOWN, Projects } from "../live.ts";

const DONE: Synced = { kind: "done", added: [], changed: [], removed: [], replaced: [] };
const HERE = { machine: "m", folder: "/a" };
const TREE = { machine: "m", folder: "/worktree" };
const context = BACKGROUND_CONTEXT;

/** Projects with one watcher, and work that ends when told. */
function started() {
	const projects = new Projects();
	projects.belongs(HERE, "/a/db");
	projects.belongs(TREE, "/a/db");
	const told: Live[] = [];
	const stop = projects.watch(TREE, (live) => told.push(live));
	let end!: (synced: Synced) => void;
	let fail!: (error: unknown) => void;
	const work = new Promise<Synced>((resolve, reject) => {
		end = resolve;
		fail = reject;
	});
	return { projects, told, stop, end, fail, work };
}

it("tells every folder of a project what runs and its step, and refuses a second one", async () => {
	const { projects, told, end, work } = started();
	const running = projects.work(
		HERE,
		{ what: "sync", by: "Ann" },
		(_context, step) => {
			step("send");
			return work;
		},
		(synced) => synced,
		context,
	);
	assert.deepEqual([projects.of(TREE).running?.by, projects.of(TREE).running?.step], ["Ann", "send"]);
	const second = projects.work(TREE, { what: "sync", by: "Bob" }, () => work, itself, context);
	await assert.rejects(second, (error) => error instanceof Busy && error.running.by === "Ann");
	end(DONE);
	await running;
	assert.equal(projects.of(TREE).running, null);
	assert.deepEqual(told.at(-1)?.outcome?.synced, DONE);
});

const itself = (synced: Synced) => synced;

it("goes on when its caller leaves, and keeps what it came to", async () => {
	const { projects, end, work } = started();
	const caller = new AbortController();
	let ended = false;
	const running = projects.work(
		HERE,
		{ what: "sync", by: "Ann" },
		async (own) => {
			const synced = await work;
			assert.equal(own.abortSignal?.aborted ?? false, false, "the work isn't its caller's");
			ended = true;
			return synced;
		},
		itself,
		withAbortSignal(caller.signal, context),
	);
	caller.abort();
	await assert.rejects(running);
	assert.notEqual(projects.of(HERE).running, null, "it still runs");
	const replaced = [{ id: "a", title: "T", field: "title", mine: "M", now: "N" }] as const;
	end({ ...DONE, replaced: [...replaced] });
	await new Promise((resolve) => setImmediate(resolve));
	assert.ok(ended);
	const { outcome } = projects.of(HERE);
	assert.ok(outcome?.synced?.kind === "done" && outcome.synced.replaced.length === 1);
});

it("keeps why it failed in words a page can translate, and starts clean the next time", async () => {
	const { projects, fail, work } = started();
	const running = projects.work(HERE, { what: "get", by: "Ann" }, () => work, itself, context);
	const message = { namespace: "x", key: "gone", params: [] };
	fail(invalid("args", "beads: gone", { message }));
	await assert.rejects(running);
	assert.deepEqual(projects.of(HERE).outcome?.failed, message);
	await projects.work(HERE, { what: "sync", by: "Ann" }, async () => DONE, itself, context);
	assert.equal(projects.of(HERE).outcome?.failed, null);
});

it("carries what was known of a folder over to the database made in it, and tells nothing twice", () => {
	const projects = new Projects();
	const told: Live[] = [];
	const stop = projects.watch(HERE, (live) => told.push(live));
	projects.update(HERE, { unfinished: true });
	projects.belongs(HERE, "/a/db");
	assert.equal(projects.of(HERE).unfinished, true);
	const count = told.length;
	projects.update(HERE, { unfinished: true });
	assert.equal(told.length, count);
	stop();
	projects.update(HERE, { version: "v" });
	assert.equal(told.length, count);
	assert.equal(projects.of({ machine: "other", folder: "/a" }), NOTHING_KNOWN);
});
