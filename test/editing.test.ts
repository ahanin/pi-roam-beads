// Making, editing, relating and deleting with the machine's own bd, beside an agent that writes too (skipped where bd
// isn't installed).
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { listIssues } from "../active.ts";
import type { EditField, Relate } from "../contract.ts";
import { create, doomedBy, editOn, relabelOn, relateOn, removeAll, uncreate } from "../editing.ts";
import { parseHeld } from "../parse.ts";
import type { Site } from "../sharing.ts";

describe("editing", { skip: spawnSync("bd", ["version"]).status !== 0 }, () => {
	let folder: string;
	let ann: Site;
	const bd = (...args: string[]) => execFileSync("bd", args, { cwd: folder, encoding: "utf8", stdio: "pipe" }).trim();
	before(() => {
		folder = mkdtempSync(join(tmpdir(), "pi-beads-editing-"));
		execFileSync("git", ["init", "-q", folder]);
		bd("init", "--prefix", "t", "--non-interactive", "--stealth", "--skip-agents", "--skip-hooks");
		ann = { env: new NodeExecutionEnv({ cwd: folder }), folder, actor: "Ann" };
	});
	after(() => rmSync(folder, { recursive: true, force: true }));

	const make = (title: string, ...more: string[]) => bd("create", title, "--silent", ...more);
	const held = (id: string) => parseHeld(bd("show", id, "--json"))!;
	const refusal = (pattern: RegExp) => (error: unknown) => pattern.test(String(error));
	const gone = (id: string) => spawnSync("bd", ["show", id], { cwd: folder }).status !== 0;

	it("makes an issue in an epic, and takes it back only while nobody touched it", async () => {
		const epic = make("Epic", "--type", "epic");
		const want = { title: "  --odd title ", type: "bug", priority: 1, parent: epic };
		const made = await create(ann, want, context);
		const { fields, parent, priority } = held(made.id);
		assert.deepEqual([fields.title, fields.type, parent, priority], ["--odd title", "bug", epic, 1]);
		await uncreate(ann, made.id, made.revision, context);
		assert.ok(gone(made.id));

		const kept = await create(ann, want, context);
		bd("comment", kept.id, "I'm on it");
		await assert.rejects(uncreate(ann, kept.id, kept.revision, context), refusal(/changed since/));
		assert.equal(gone(kept.id), false);
	});

	it("changes each field and changes it back", async () => {
		const id = make("Title");
		const values: [EditField, string][] = [
			["title", "-- Another"],
			["type", "chore"],
			["description", '- one\n- **two**\n\n"three" $HOME `x`'],
			["acceptance", "It works"],
			["design", "So"],
			["notes", "First"],
			["notes", "Second"],
			["due", "2999-01-05"],
			["estimate", "90"],
			["spec", "docs/spec.md"],
			["external", "gh-9"],
		];
		for (const [field, to] of values) {
			const from = held(id).fields[field];
			await editOn(ann, { id, field, from, to }, context);
			assert.equal(held(id).fields[field], to, field);
			await editOn(ann, { id, field, from: to, to: from }, context);
			assert.equal(held(id).fields[field], from, `${field}, back`);
			await editOn(ann, { id, field, from, to }, context);
		}
		await assert.rejects(
			editOn(ann, { id, field: "title", from: "-- Another", to: " " }, context),
			refusal(/no title/),
		);
	});

	it("doesn't write over what an agent wrote in the same field, and minds no other field", async () => {
		const id = make("Shared", "--description", "Old");
		bd("--actor=agent", "update", id, "--claim");
		bd("--actor=agent", "update", id, "--description", "The agent's");
		const edit = { id, field: "description", from: "Old", to: "Mine" } as const;
		await assert.rejects(editOn(ann, edit, context), refusal(/changed meanwhile/));
		assert.equal(held(id).fields.description, "The agent's");
		await editOn(ann, { id, field: "title", from: "Shared", to: "Renamed" }, context);
		const now = held(id);
		assert.deepEqual([now.fields.title, now.fields.description, now.assignee], ["Renamed", "The agent's", "agent"]);
	});

	it("puts labels on and takes them off, leaving an agent's alone", async () => {
		const id = make("Labelled", "--labels", "old,both");
		bd("--actor=agent", "label", "add", id, "agents");
		const done = await relabelOn(ann, { id, add: ["new one", "both"], remove: ["old", "gone"] }, context);
		assert.deepEqual(done, { id, add: ["new one"], remove: ["old"] });
		assert.deepEqual(held(id).labels.sort(), ["agents", "both", "new one"]);
		await relabelOn(ann, { id, add: done.remove, remove: done.add }, context);
		assert.deepEqual(held(id).labels.sort(), ["agents", "both", "old"]);
	});

	it("makes each relation and takes it back, and refuses a circle", async () => {
		const [a, b, epic] = [make("A"), make("B"), make("E", "--type", "epic")];
		const now = async () => {
			const { issues } = await listIssues(ann.env, folder, context);
			const one = issues.find((each) => each.id === a)!;
			return { status: one.status, parent: one.parent, links: one.links, blocked: one.blockers.length > 0 };
		};
		const seen = { status: "open", assignee: "", priority: 2 };
		const before = await now();
		const cases: [Relate, object][] = [
			[
				{ kind: "add", from: a, to: b, type: "blocks" },
				{ links: [{ to: b, type: "blocks" }], blocked: true },
			],
			[{ kind: "add", from: a, to: b, type: "relates-to" }, { links: [{ to: b, type: "relates-to" }] }],
			[{ kind: "add", from: a, to: b, type: "discovered-from" }, { links: [{ to: b, type: "discovered-from" }] }],
			[{ kind: "move", id: a, was: "", to: epic }, { parent: epic }],
			[
				{ kind: "close", id: a, to: b, as: "duplicates", seen },
				{ status: "closed", links: [{ to: b, type: "duplicates" }] },
			],
			[
				{ kind: "close", id: a, to: b, as: "supersedes", seen },
				{ status: "closed", links: [{ to: b, type: "supersedes" }] },
			],
		];
		for (const [relate, expected] of cases) {
			const back = await relateOn(ann, relate, context);
			assert.deepEqual(await now(), { ...before, ...expected }, JSON.stringify(relate));
			await relateOn(ann, back, context);
			assert.deepEqual(await now(), before, `${JSON.stringify(relate)}, taken back`);
		}
		await relateOn(ann, { kind: "add", from: a, to: b, type: "blocks" }, context);
		await assert.rejects(relateOn(ann, { kind: "add", from: b, to: a, type: "blocks" }, context), refusal(/a cycle/));
		await assert.rejects(relateOn(ann, { kind: "add", from: a, to: a, type: "blocks" }, context), refusal(/itself/));
		await assert.rejects(
			relateOn(ann, { kind: "move", id: a, was: "t-other", to: epic }, context),
			refusal(/changed/),
		);
	});

	it("deletes only what the person saw would go", async () => {
		const epic = make("Doomed", "--type", "epic");
		const child = make("Child", "--parent", epic);
		const beside = make("Beside");
		bd("dep", "add", beside, child);
		const doomed = await doomedBy(ann, epic, context);
		assert.deepEqual(doomed.map((each) => each.title).sort(), ["Child", "Doomed"]);
		const ids = doomed.map((each) => each.id);
		assert.equal(gone(child), false, "looking deletes nothing");
		const late = make("Added meanwhile", "--parent", epic);
		await assert.rejects(removeAll(ann, epic, ids, context), refusal(/something else/));
		assert.equal(gone(epic), false);
		await removeAll(ann, epic, [...ids, late], context);
		assert.deepEqual([epic, child, late, beside].map(gone), [true, true, true, false]);
	});
});
