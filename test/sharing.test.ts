// Setting up and sharing with the machine's own git and bd: a project on two machines and the repository between them
// (skipped where bd isn't installed). Each promise the pane makes about a person's project is a case here.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { databaseOf } from "../bd.ts";
import type { Synced } from "../contract.ts";
import { commitSettings, unfinishedIn } from "../git.ts";
import { connect, disconnect, putBack, type Site, setUp, sharingOf, startOf, sync } from "../sharing.ts";

const skip = spawnSync("bd", ["version"]).status !== 0;

describe("setup and sharing", { skip }, () => {
	let root: string;
	let env: NodeExecutionEnv;
	let made = 0;
	let hub: string;
	before(() => {
		root = realpathSync(mkdtempSync(join(tmpdir(), "pi-beads-sharing-")));
		env = new NodeExecutionEnv({ cwd: root });
	});
	after(() => rmSync(root, { recursive: true, force: true }));
	beforeEach(() => {
		hub = join(root, `hub${++made}.git`);
		execFileSync("git", ["init", "-q", "--bare", hub]);
	});

	const git = (cwd: string, ...args: string[]) =>
		execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@t.test", ...args], {
			cwd,
			encoding: "utf8",
		}).trim();
	const bd = (cwd: string, ...args: string[]) =>
		execFileSync("bd", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
	/** A clone of `hub` for person `name`; the first one makes its first commit. */
	const clone = (name: string): Site => {
		const folder = join(root, `${name}${made}`);
		execFileSync("git", ["clone", "-q", hub, folder], { stdio: "ignore" });
		git(folder, "config", "user.name", name);
		git(folder, "config", "user.email", `${name}@t.test`);
		if (spawnSync("git", ["rev-parse", "--verify", "HEAD"], { cwd: folder }).status !== 0) {
			writeFileSync(join(folder, "AGENTS.md"), "# Mine\n");
			git(folder, "add", "-A");
			git(folder, "commit", "-qm", "first");
			git(folder, "push", "-q", "origin", "HEAD");
		}
		return { env, folder, actor: name };
	};
	const EVERYONE = { audience: "everyone", agents: false, name: "shop", unseen: false } as const;
	const ME = { ...EVERYONE, audience: "me" } as const;
	const BOTH = { how: "both", publish: false, keep: undefined } as const;
	const titles = (site: Site) =>
		(JSON.parse(bd(site.folder, "list", "--all", "--json")) as { title: string }[]).map((row) => row.title).sort();
	const start = (site: Site) => startOf(env, site.folder, "/nowhere", context);
	const refusal = (pattern: RegExp) => (error: unknown) => pattern.test(String(error));
	const done = (synced: Synced) => {
		assert.equal(synced.kind, "done");
		return synced as Extract<Synced, { kind: "done" }>;
	};

	it("sets up for everyone: one commit of bd's files, no hooks, the person's own work left alone", async () => {
		const ann = clone("ann");
		const hook = join(ann.folder, ".git/hooks/pre-commit");
		mkdirSync(join(ann.folder, ".git/hooks"), { recursive: true });
		writeFileSync(hook, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
		writeFileSync(join(ann.folder, "draft.txt"), "not done");
		const files = await setUp(ann, "/nowhere", EVERYONE, context);
		assert.ok(
			files.length > 0 && files.every((file) => file.startsWith(".beads/") || file === ".gitignore"),
			`${files}`,
		);
		assert.equal(spawnSync("git", ["config", "core.hooksPath"], { cwd: ann.folder }).status, 1, "no hooks path");
		assert.equal(readFileSync(hook, "utf8"), "#!/bin/sh\nexit 0\n");
		assert.equal(git(ann.folder, "status", "--short"), "?? draft.txt");
		assert.match(bd(ann.folder, "create", "One", "--silent"), /^shop-/);
		assert.equal(git(ann.folder, "ls-remote", hub).includes("refs/dolt"), false, "nothing was sent");
	});

	it("adds instructions for agents to what the project has, when asked", async () => {
		const ann = clone("ann");
		assert.deepEqual((await start(ann)).present, ["AGENTS.md"]);
		const files = await setUp(ann, "/nowhere", { ...EVERYONE, agents: true }, context);
		assert.ok(files.includes("AGENTS.md") && files.includes("CLAUDE.md"));
		assert.match(readFileSync(join(ann.folder, "AGENTS.md"), "utf8"), /^# Mine\n[\s\S]*bd /);
		assert.equal(spawnSync("git", ["config", "core.hooksPath"], { cwd: ann.folder }).status, 1);
	});

	it("sees a setup cut off before its commit, and finishes it with bd's settings alone", async () => {
		const ann = clone("ann");
		const cut = new AbortController();
		setTimeout(() => cut.abort(), 1_500);
		await assert.rejects(setUp(ann, "/nowhere", EVERYONE, withAbortSignal(cut.signal, context)));
		// However far it came, bd's settings are there and git doesn't know them.
		if (!existsSync(join(ann.folder, ".beads/config.yaml")))
			bd(ann.folder, "init", "--non-interactive", "--skip-agents", "--skip-hooks");
		if (git(ann.folder, "ls-files", ".beads") !== "") git(ann.folder, "reset", "-q", "--mixed", "HEAD~1");
		assert.equal(await unfinishedIn(env, ann.folder, context), true);
		writeFileSync(join(ann.folder, "mine.txt"), "staged, not done");
		git(ann.folder, "add", "mine.txt");
		await commitSettings(env, ann.folder, context);
		assert.equal(await unfinishedIn(env, ann.folder, context), false);
		assert.ok(
			git(ann.folder, "show", "--name-only", "--format=", "HEAD")
				.split("\n")
				.every((file) => file.startsWith(".beads/")),
		);
		assert.match(git(ann.folder, "status", "--short"), /^A {2}mine\.txt$/m, "still staged, still theirs");
		const bob = clone("bob");
		await setUp(bob, "/nowhere", ME, context);
		assert.equal(await unfinishedIn(env, bob.folder, context), false, "a private setup keeps out of git on purpose");
	});

	it("sets up for one person without git noticing, from a folder inside the repository too", async () => {
		const ann = clone("ann");
		const inside = join(ann.folder, "src");
		mkdirSync(inside);
		const head = git(ann.folder, "rev-parse", "HEAD");
		assert.deepEqual(await setUp({ ...ann, folder: inside }, "/nowhere", ME, context), []);
		assert.equal(git(ann.folder, "rev-parse", "HEAD"), head);
		assert.equal(git(ann.folder, "status", "--short"), "");
		assert.ok(existsSync(join(ann.folder, ".beads")), "at the repository's top");
		assert.ok(await databaseOf(env, inside, context));
	});

	it("refuses to take along uncommitted files, the home folder, a worktree and a remote that doesn't answer, changing nothing", async () => {
		const ann = clone("ann");
		await assert.rejects(setUp(ann, ann.folder, EVERYONE, context), refusal(/home/));
		git(ann.folder, "worktree", "add", "-q", `${ann.folder}-tree`);
		await assert.rejects(
			setUp({ ...ann, folder: `${ann.folder}-tree` }, "/nowhere", ME, context),
			refusal(/worktree/),
		);
		writeFileSync(join(ann.folder, "staged"), "x");
		git(ann.folder, "add", "staged");
		await assert.rejects(setUp(ann, "/nowhere", EVERYONE, context), refusal(/uncommitted/));
		git(ann.folder, "reset", "-q");
		writeFileSync(join(ann.folder, "AGENTS.md"), "# Mine, being edited\n");
		assert.deepEqual((await start(ann)).swept, ["AGENTS.md"], "bd would commit it unasked");
		await assert.rejects(setUp(ann, "/nowhere", EVERYONE, context), refusal(/uncommitted/));
		git(ann.folder, "checkout", "-q", "AGENTS.md");
		git(ann.folder, "remote", "set-url", "origin", join(root, "gone.git"));
		assert.equal((await start(ann)).holds, "unknown");
		await assert.rejects(setUp(ann, "/nowhere", EVERYONE, context), refusal(/didn't answer/));
		assert.equal(existsSync(join(ann.folder, ".beads")), false);
	});

	it("shares only once agreed to, and a second machine gets the issues, both ways of setting up", async () => {
		const ann = clone("ann");
		await setUp(ann, "/nowhere", EVERYONE, context);
		bd(ann.folder, "create", "One", "--silent");
		const before = await sharingOf(env, ann.folder, context);
		assert.ok(before.kind === "remote" && before.first, "bd named the project's remote by itself");
		await assert.rejects(sync(ann, BOTH, context), refusal(/agreed/));
		assert.equal(git(ann.folder, "ls-remote", hub).includes("refs/dolt"), false);
		done(await sync(ann, { ...BOTH, publish: true }, context));
		for (const [name, want] of [
			["bob", EVERYONE],
			["cat", ME],
		] as const) {
			const site = clone(name);
			assert.equal((await start(site)).holds, "issues");
			await setUp(site, "/nowhere", want, context);
			assert.deepEqual(titles(site), ["One"], name);
		}
	});

	it("gets the issues of a clone that has bd's settings and no database", async () => {
		const ann = clone("ann");
		await setUp(ann, "/nowhere", EVERYONE, context);
		bd(ann.folder, "create", "One", "--silent");
		done(await sync(ann, { ...BOTH, publish: true }, context));
		git(ann.folder, "push", "-q", "origin", "HEAD");
		const bob = clone("bob");
		assert.equal(await databaseOf(env, bob.folder, context), undefined);
		assert.equal((await start(bob)).configured, true);
		await setUp(bob, "/nowhere", EVERYONE, context);
		assert.deepEqual(titles(bob), ["One"]);
	});

	/** Ann and Bob with one shared issue each knows. */
	const shared = async () => {
		const ann = clone("ann");
		await setUp(ann, "/nowhere", ME, context);
		const id = bd(ann.folder, "create", "One", "--silent");
		done(await connect(ann, hub, context));
		const bob = clone("bob");
		await setUp(bob, "/nowhere", ME, context);
		return { ann, bob, id };
	};

	it("says what waits, what came in and what was replaced, and puts it back", async () => {
		const { ann, bob, id } = await shared();
		bd(ann.folder, "update", id, "--title", "Ann's", "--priority", "0");
		await new Promise((resolve) => setTimeout(resolve, 1_100));
		bd(bob.folder, "update", id, "--title", "Bob's");
		bd(bob.folder, "create", "Two", "--silent");
		done(await sync(bob, BOTH, context));
		const waits = await sharingOf(env, ann.folder, context);
		assert.ok(waits.kind === "remote" && waits.send > 0 && waits.get > 0 && waits.why === null);
		const synced = done(await sync(ann, BOTH, context));
		assert.deepEqual(
			synced.added.map((each) => each.title),
			["Two"],
		);
		assert.deepEqual(synced.replaced, [{ id, title: "Bob's", field: "title", mine: "Ann's", now: "Bob's" }]);
		await putBack(ann, synced.replaced[0]!, context);
		assert.deepEqual(titles(ann), ["Ann's", "Two"]);
		await assert.rejects(putBack(ann, synced.replaced[0]!, context), refusal(/changed again/));
		const events = bd(ann.folder, "history", id, "--events", "--json");
		assert.match(events, /"actor":\s*"ann"/, "under the person's name");
	});

	for (const keep of ["mine", "theirs"] as const)
		it(`stops at a conflict with nothing lost, and keeps ${keep}`, async () => {
			const { ann, bob, id } = await shared();
			bd(ann.folder, "delete", id, "--force");
			bd(ann.folder, "create", "From Ann", "--silent");
			done(await sync(ann, BOTH, context));
			bd(bob.folder, "update", id, "--title", "Bob needs it");
			bd(bob.folder, "create", "From Bob", "--silent");
			const conflict = await sync(bob, BOTH, context);
			assert.equal(conflict.kind, "conflict");
			if (conflict.kind !== "conflict") return;
			assert.ok(conflict.here.some((each) => each.title === "Bob needs it"));
			assert.ok(conflict.there.some((each) => each.title === "From Ann"));
			assert.deepEqual(titles(bob), ["Bob needs it", "From Bob"]);
			done(await sync(bob, { ...BOTH, keep }, context));
			const both = keep === "mine" ? ["Bob needs it", "From Ann", "From Bob"] : ["From Ann", "From Bob"];
			assert.deepEqual(titles(bob), both);
			done(await sync(ann, BOTH, context));
			assert.deepEqual(titles(ann), both, "the other machine agrees");
		});

	it("leaves no trace of a remote that is gone, empty or holds other issues", async () => {
		const { bob } = await shared();
		const dan = { ...clone("dan"), actor: "dan" };
		await setUp(dan, "/nowhere", { ...ME, unseen: true }, context);
		const lone = join(root, `lone${made}`);
		mkdirSync(lone);
		git(lone, "init", "-q");
		const site = { env, folder: lone, actor: "eve" };
		await setUp(site, "/nowhere", ME, context);
		bd(lone, "create", "Apart", "--silent");
		const empty = join(root, `empty${made}.git`);
		execFileSync("git", ["init", "-q", "--bare", empty]);
		await assert.rejects(connect(site, hub, context), refusal(/other issues/));
		await assert.rejects(connect(site, empty, context), refusal(/empty/));
		await assert.rejects(connect(site, join(root, "gone.git"), context), refusal(/didn't answer/));
		assert.equal((await sharingOf(env, lone, context)).kind, "none");
		assert.deepEqual(titles(site), ["Apart"]);
		await disconnect(bob, context);
		assert.equal((await sharingOf(env, bob.folder, context)).kind, "none");
		assert.ok(git(bob.folder, "ls-remote", hub).includes("refs/dolt/data"), "what was sent stays");
	});
});
