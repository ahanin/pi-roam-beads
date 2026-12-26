// Acting on issues with the machine's own bd, beside an agent that changes the same ones (skipped where bd isn't
// installed): every act does what it says and is taken back whole, and neither side's change is written over.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { actOn, undoOn } from "../acting.ts";
import { showIssue } from "../bd.ts";
import type { Act, Undo } from "../contract.ts";
import { parseHeld } from "../parse.ts";
import type { Site } from "../sharing.ts";

describe("acting", { skip: spawnSync("bd", ["version"]).status !== 0 }, () => {
	let folder: string;
	let ann: Site;
	const bd = (...args: string[]) => execFileSync("bd", args, { cwd: folder, encoding: "utf8", stdio: "pipe" }).trim();
	before(() => {
		folder = mkdtempSync(join(tmpdir(), "pi-beads-acting-"));
		execFileSync("git", ["init", "-q", folder]);
		bd("init", "--prefix", "t", "--non-interactive", "--stealth", "--skip-agents", "--skip-hooks");
		ann = { env: new NodeExecutionEnv({ cwd: folder }), folder, actor: "Ann Lee" };
	});
	after(() => rmSync(folder, { recursive: true, force: true }));

	const make = (title: string, ...more: string[]) => bd("create", title, "--silent", ...more);
	const held = (id: string) => parseHeld(bd("show", id, "--json"))!;
	const stands = (id: string) => {
		const { status, assignee, priority, defer } = held(id);
		return { status, assignee, priority, defer: defer !== "" };
	};
	const act = (id: string, what: Act) => actOn(ann, id, held(id), what, context);
	const undoOf = async (id: string, what: Act): Promise<Undo> => {
		const acted = await act(id, what);
		assert.ok(acted.kind === "done" && acted.undo !== null, what.kind);
		return acted.undo;
	};
	const refusal = (pattern: RegExp) => (error: unknown) => pattern.test(String(error));

	it("does each act and takes it back whole", async () => {
		const free = make("Free");
		const mine = make("Mine");
		bd("--actor=Ann Lee", "update", mine, "--claim");
		const theirs = make("Theirs");
		bd("--actor=agent", "update", theirs, "--claim");
		const done = make("Done");
		bd("close", done);
		const later = make("Later");
		bd("update", later, "--defer", "+3d");
		const OPEN = { status: "open", assignee: "", priority: 2, defer: false };
		const cases: [string, Act, object][] = [
			[free, { kind: "claim" }, { ...OPEN, status: "in_progress", assignee: "Ann Lee" }],
			[free, { kind: "close", reason: "Not needed" }, { ...OPEN, status: "closed" }],
			[free, { kind: "defer", until: "+1w" }, { ...OPEN, status: "deferred", defer: true }],
			[free, { kind: "defer", until: "2999-01-04" }, { ...OPEN, status: "deferred", defer: true }],
			[free, { kind: "assign", to: "agent two" }, { ...OPEN, assignee: "agent two" }],
			[free, { kind: "priority", to: 0 }, { ...OPEN, priority: 0 }],
			[mine, { kind: "release" }, OPEN],
			[mine, { kind: "close", reason: "" }, { ...OPEN, status: "closed", assignee: "Ann Lee" }],
			[theirs, { kind: "release" }, OPEN],
			[theirs, { kind: "priority", to: 1 }, { ...OPEN, status: "in_progress", assignee: "agent", priority: 1 }],
			[theirs, { kind: "close", reason: "Moot", over: true }, { ...OPEN, status: "closed", assignee: "agent" }],
			[done, { kind: "reopen" }, OPEN],
			[later, { kind: "comeBack" }, OPEN],
		];
		for (const [id, what, expected] of cases) {
			const before = stands(id);
			const undo = await undoOf(id, what);
			assert.deepEqual(stands(id), expected, `${what.kind} on ${id}`);
			await undoOn(ann, undo, context);
			assert.deepEqual(stands(id), before, `${what.kind} on ${id}, taken back`);
		}
		assert.match(bd("history", free, "--events", "--json"), /"actor":\s*"Ann Lee"/);
		assert.match(JSON.stringify(await showIssue(ann.env, folder, theirs, context)), /Closed: Moot/);
	});

	it("answers a question and approves a gate, each taken back", async () => {
		const question = make("Which one?", "--labels", "human");
		const answered = await undoOf(question, { kind: "answer", text: "--the second\n\nIt is *cheaper*." });
		assert.equal(held(question).status, "closed");
		const { comments } = await showIssue(ann.env, folder, question, context);
		assert.deepEqual(
			comments.map(({ author, text }) => [author, text]),
			[["Ann Lee", "Response: --the second\n\nIt is *cheaper*."]],
		);
		await undoOn(ann, answered, context);
		assert.equal(held(question).status, "open");
		await undoOf(question, { kind: "dismiss" });

		const waits = make("Waits");
		bd("gate", "create", "--type=human", "--blocks", waits, "--title", "May it?");
		const [gate] = JSON.parse(bd("gate", "list", "--json")) as { id: string }[];
		const approved = await undoOf(gate!.id, { kind: "approve" });
		assert.equal(bd("blocked", "--json").includes(waits), false);
		await undoOn(ann, approved, context);
		assert.equal(bd("blocked", "--json").includes(waits), true, "it holds the work up again");
	});

	it("asks before it closes what an agent works on, and passes over nothing else bd refuses", async () => {
		const epic = make("Epic", "--type", "epic");
		make("Open child", "--parent", epic);
		bd("--actor=agent", "update", epic, "--claim");
		assert.deepEqual(await act(epic, { kind: "close", reason: "" }), { kind: "held", by: "agent" });
		await assert.rejects(act(epic, { kind: "close", reason: "", over: true }), refusal(/open children/));
		const blocked = make("Blocked");
		bd("dep", "add", blocked, make("Blocker"));
		await assert.rejects(act(blocked, { kind: "close", reason: "" }), refusal(/blocked/));
		assert.deepEqual([held(epic).status, held(blocked).status], ["in_progress", "open"]);
	});

	it("never writes over what an agent did meanwhile, neither acting nor taking back", async () => {
		const id = make("Shared");
		const seen = held(id);
		bd("--actor=agent", "update", id, "--claim");
		for (const what of [{ kind: "claim" }, { kind: "close", reason: "" }, { kind: "priority", to: 0 }] as const)
			await assert.rejects(actOn(ann, id, seen, what, context), refusal(/changed meanwhile/), what.kind);
		assert.deepEqual([held(id).assignee, held(id).status], ["agent", "in_progress"]);
		assert.equal((await actOn(ann, id, seen, { kind: "comment", text: "Hello" }, context)).kind, "done");

		const undo = await undoOf(id, { kind: "priority", to: 0 });
		bd("--actor=agent", "update", id, "--title", "Shared, renamed");
		await assert.rejects(undoOn(ann, undo, context), refusal(/changed since/));
		assert.equal(held(id).priority, 0);
	});

	it("starts an issue assigned to me but never takes one assigned to another", async () => {
		const theirs = make("Reserved", "--assignee=agent");
		await assert.rejects(act(theirs, { kind: "claim" }), refusal(/assigned elsewhere/));
		assert.equal(held(theirs).assignee, "agent");
		const mine = make("For me", "--assignee=Ann Lee");
		const undo = await undoOf(mine, { kind: "claim" });
		assert.equal(held(mine).status, "in_progress");
		await undoOn(ann, undo, context);
		assert.deepEqual([held(mine).status, held(mine).assignee], ["open", "Ann Lee"]);
	});

	it("lets one of many at once win, and tells the others", async () => {
		const id = make("Wanted");
		const seen = held(id);
		const people = ["A", "B", "C"].map((actor) =>
			actOn({ ...ann, actor }, id, seen, { kind: "claim" }, context).then(
				() => actor,
				() => undefined,
			),
		);
		const won = (await Promise.all(people)).filter((each) => each !== undefined);
		assert.deepEqual(won, [held(id).assignee]);
	});
});
