// The reads against the machine's own `bd`, on a database made for the test (skipped where bd isn't installed).
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { listIssues } from "../active.ts";
import { commitOf, databaseOf, showIssue } from "../bd.ts";
import type { IssueSubject } from "../mention.ts";
import { findIssues } from "../pages.ts";
import { Signals, signalOf } from "../signal.ts";
import { expandIssue } from "../worker.ts";

const installed = spawnSync("bd", ["version"]).status === 0;

describe("bd", { skip: !installed }, () => {
	let root: string;
	let folder: string;
	let env: NodeExecutionEnv;
	const bd = (...args: string[]) => execFileSync("bd", args, { cwd: folder, encoding: "utf8", stdio: "pipe" }).trim();
	before(() => {
		root = mkdtempSync(join(tmpdir(), "pi-beads-"));
		folder = join(root, "project");
		execFileSync("git", ["init", "-q", folder]);
		env = new NodeExecutionEnv({ cwd: root });
		bd("init", "--prefix", "t", "--non-interactive");
	});
	after(() => rmSync(root, { recursive: true, force: true }));

	it("lists open and closed issues with their parents, and one's texts", async () => {
		const epic = bd("create", "An epic", "--type", "epic", "--silent");
		const child = bd("create", "A child", "--parent", epic, "--description", "Some *words*", "--silent");
		const done = bd("create", "Done", "--silent");
		bd("update", child, "--status", "in_progress");
		bd("close", done, "--reason", "Finished");
		const read = await listIssues(env, folder, context);
		const byId = new Map(read.issues.map((issue) => [issue.id, issue]));
		assert.equal(byId.get(epic)?.type, "epic");
		assert.equal(byId.get(child)?.parent, epic);
		assert.equal(byId.get(child)?.status, "in_progress");
		assert.equal(byId.get(done)?.status, "closed");
		assert.equal((await showIssue(env, folder, child, context)).description, "Some *words*");
		assert.equal((await showIssue(env, folder, done, context)).closeReason, "Finished");
	});

	it("signals every kind of write without bd saying so, and no read", async () => {
		const database = await databaseOf(env, folder, context);
		assert.ok(database);
		const signal = () => signalOf(env, database, context);
		const id = bd("create", "Signalled", "--silent");
		const other = bd("create", "Other", "--silent");
		let last = await signal();
		assert.notEqual(last, "");
		await listIssues(env, folder, context);
		await showIssue(env, folder, id, context);
		assert.equal(await signal(), last, "reading signals nothing");
		// bd rewrites its index while it reads.
		const seen = new Set<string>();
		for (let read = 0; read < 3; read++) {
			let done = false;
			const reading = listIssues(env, folder, context).finally(() => {
				done = true;
			});
			while (!done) seen.add(await signal());
			await reading;
		}
		assert.deepEqual([...seen], [last], "nor while reading");
		for (const write of [
			["update", id, "--title", "Renamed"],
			["comment", id, "Said"],
			["label", "add", id, "tagged"],
			["dep", "add", id, other],
			["--dolt-auto-commit", "off", "update", id, "--title", "Uncommitted"],
			["delete", id, "--force"],
		]) {
			bd(...write);
			const next = await signal();
			assert.notEqual(next, last, write.join(" "));
			last = next;
		}
		assert.equal(await signalOf(env, join(root, "nowhere"), context), "");
	});

	it("asks for the commit once while the files stand, and again after a write", async () => {
		const database = await databaseOf(env, folder, context);
		assert.ok(database);
		let asked = 0;
		const signals = new Signals();
		const state = () =>
			signals.state(
				env,
				"here",
				database,
				() => {
					asked++;
					return commitOf(env, folder, context);
				},
				context,
			);
		const first = await state();
		assert.equal(await state(), first);
		assert.equal(asked, 1);
		bd("create", "Newer", "--silent");
		assert.notEqual(await state(), first);
		assert.equal(asked, 2);
	});

	it("answers none outside a database, and refuses an unknown id or an option as one", async () => {
		assert.equal(await databaseOf(env, root, context), undefined);
		assert.ok(await databaseOf(env, folder, context));
		await assert.rejects(showIssue(env, folder, "t-nothere", context));
		await assert.rejects(showIssue(env, folder, "--help", context), /no issue/);
	});

	it("agrees with bd on what is blocked and ready, for every relation and gate that blocks", async () => {
		const make = (title: string, ...more: string[]) => bd("create", title, "--silent", ...more);
		const blocker = make("Blocker");
		const epic = make("Blocked epic", "--type", "epic");
		const child = make("Child of a blocked epic", "--parent", epic);
		const conditional = make("Conditional");
		const waits = make("Waits for the epic's children");
		const outside = make("Outside");
		bd("dep", "add", epic, blocker);
		bd("dep", "add", conditional, blocker, "--type", "conditional-blocks");
		bd("dep", "add", waits, epic, "--type", "waits-for");
		bd("dep", "add", outside, "external:other:api");
		const held = ["human", "timer", "gh:pr", "gh:run", "bead"].map((type) => {
			const id = make(`Held by ${type}`);
			bd("gate", "create", `--type=${type}`, "--blocks", id, "--await-id", blocker, "--timeout", "30m");
			return id;
		});
		const { issues } = await listIssues(env, folder, context);
		const byId = new Map(issues.map((issue) => [issue.id, issue]));
		for (const id of [epic, child, conditional, waits, outside, ...held])
			assert.ok(byId.get(id)!.blockers.length > 0, `${byId.get(id)!.title} is blocked`);
		assert.equal(byId.get(blocker)?.ready, true);
		assert.deepEqual(
			held.map((id) => byId.get(byId.get(id)!.blockers[0]!)?.gate?.type),
			["human", "timer", "gh:pr", "gh:run", "bead"],
		);
		const ids = (...args: string[]) =>
			(JSON.parse(bd(...args, "--json")) as { id: string }[]).map((row) => row.id).sort();
		const where = (test: (issue: (typeof issues)[number]) => boolean) =>
			issues
				.filter(test)
				.map((issue) => issue.id)
				.sort();
		assert.deepEqual(
			where((issue) => issue.blockers.length > 0),
			ids("blocked"),
		);
		assert.deepEqual(
			where((issue) => issue.ready),
			ids("ready", "--limit", "0"),
		);
	});

	it("has a commit that writes change and the pane's own reads don't", async () => {
		const id = bd("create", "Watched", "--silent");
		const before = await commitOf(env, folder, context);
		assert.ok(before);
		await listIssues(env, folder, context);
		await showIssue(env, folder, id, context);
		assert.equal(await commitOf(env, folder, context), before);
		bd("label", "add", id, "x");
		assert.notEqual(await commitOf(env, folder, context), before);
	});

	it("finds words in titles, descriptions and notes, whatever they hold", async () => {
		const title = bd("create", "The heron lands", "--silent");
		const texts = bd("create", "Plain", "--description", "a heron (grey) \\ here", "--silent");
		bd("update", texts, "--notes", 'and "quoted');
		const find = async (...words: string[]) =>
			(await findIssues(env, folder, words, context)).issues.map((issue) => issue.id).sort();
		assert.deepEqual(await find("HERON"), [title, texts].sort());
		assert.deepEqual(await find("heron", '"quoted'), [texts]);
		assert.deepEqual(await find("(grey)", "\\"), [texts]);
		assert.deepEqual(await find('x" OR title="Plain'), []);
		assert.deepEqual(await find(), []);
	});

	it("gives an agent a mentioned issue: how it stands, its texts and comments, within what a message may take", async () => {
		const id = bd("create", "Mentioned", "--description", "Line one\nLine two", "--labels", "a,b", "--silent");
		bd("--actor=Ann", "comment", id, "Look here");
		const budget = { bytes: 10_000, lines: 100, images: 0 };
		const subject = { machine: "m", folder, id } as IssueSubject;
		const read = await expandIssue(subject, env, budget, context);
		assert.ok(read.kind === "expanded" && read.content[0]?.type === "text" && read.cut === undefined);
		assert.deepEqual(Object.fromEntries(read.attributes), {
			title: "Mentioned",
			type: "task",
			status: "open",
			priority: "P2",
			labels: "a, b",
		});
		assert.match(read.content[0].text, /## Description\n\nLine one\nLine two[\s\S]*### Ann, .*\n\nLook here/);
		const short = await expandIssue(subject, env, { ...budget, lines: 3 }, context);
		assert.ok(short.kind === "expanded" && short.content[0]?.type === "text" && short.cut !== undefined);
		assert.equal(short.content[0].text, "## Description\n\nLine one");
		assert.equal((await expandIssue({ ...subject, id: "t-none" }, env, budget, context)).kind, "failed");
	});
});
