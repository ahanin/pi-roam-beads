// The reads against the machine's own `bd`, on a database made for the test (skipped where bd isn't installed).
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { listIssues, showIssue } from "../bd.ts";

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
		assert.equal(read.kind, "issues");
		if (read.kind !== "issues") return;
		const byId = new Map(read.issues.map((issue) => [issue.id, issue]));
		assert.equal(byId.get(epic)?.type, "epic");
		assert.equal(byId.get(child)?.parent, epic);
		assert.equal(byId.get(child)?.status, "in_progress");
		assert.equal(byId.get(done)?.status, "closed");
		assert.equal((await showIssue(env, folder, child, context)).description, "Some *words*");
		assert.equal((await showIssue(env, folder, done, context)).closeReason, "Finished");
	});

	it("answers none outside a database, and refuses an unknown id or an option as one", async () => {
		assert.deepEqual(await listIssues(env, root, context), { kind: "none" });
		await assert.rejects(showIssue(env, folder, "t-nothere", context));
		await assert.rejects(showIssue(env, folder, "--help", context), /no issue/);
	});
});
