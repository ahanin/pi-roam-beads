// Setting up a project's issues and sharing them, as rules over git and bd. What bd does by itself and the pane must not:
// install git hooks, take staged files into its commit, start a second history beside one the remote holds, publish without
// a yes, and replace a person's change without a word.
import { appendedPath, type Context, invalid, type MessageData } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { addressOf, gitUrlOf, idNameOf, shownOf } from "./address.ts";
import { bd, failed, parsed, READING, wordsOf } from "./bd.ts";
import {
	type Field,
	NAMED_MAX,
	type Named,
	type Replaced,
	type Sharing,
	type Start,
	type Step,
	type Synced,
} from "./contract.ts";
import { type Held, headOf, heldBy, lastCommitFiles, originOf, repositoryOf, sweptIn, whySilent } from "./git.ts";
import { messages } from "./messages.ts";
import { type Difference, parseDiff, parseField, parseRemotes, parseRevision, parseStanding } from "./parse.ts";
import type { Output } from "./run.ts";

const LOCAL_MS = 120_000;
const REMOTE_MS = 180_000;

/** Files bd adds instructions for agents to, where a project may have its own. */
const AGENTS_FILES = ["AGENTS.md", "CLAUDE.md", ".claude/settings.json", ".codex/config.toml", ".cursor/hooks.json"];

/** Where a change is made, and by whom: `actor` stands on it in bd. */
export type Site = { readonly env: ExecutionEnv; readonly folder: string; readonly actor: string };

const refused = (words: string, message: MessageData) => invalid("args", `beads: ${words}`, { message });

/** Runs `bd <args>` as `site`'s actor, without bd's own push after a write. */
const write = (
	{ env, folder, actor }: Site,
	args: readonly string[],
	context: Context,
	timeout = LOCAL_MS,
	onLine?: (line: string) => void,
) => bd(env, folder, ["--sandbox", `--actor=${actor}`, ...args], context, timeout, onLine);

const look = (env: ExecutionEnv, folder: string, args: readonly string[], context: Context) =>
	bd(env, folder, [...READING, ...args], context);

/** What setting up issues for `folder` would meet (`Start`), and the remote as git has it. */
export async function startOf(
	env: ExecutionEnv,
	folder: string,
	home: string,
	context: Context,
): Promise<Omit<Start, "mayChange" | "root"> & { readonly root: string; readonly origin: string | undefined }> {
	const repository = await repositoryOf(env, folder, context);
	const root = repository?.top ?? folder;
	const origin = repository === undefined ? undefined : await originOf(env, root, context);
	const held: Held | undefined = origin === undefined ? undefined : await heldBy(env, root, origin, context);
	const there = async (file: string) => {
		const found = await env.exists(appendedPath(root, file) ?? file, context);
		return found.ok && found.value;
	};
	const present: string[] = [];
	for (const file of AGENTS_FILES) if (await there(file)) present.push(file);
	return {
		root,
		origin,
		git: repository !== undefined,
		place: repository?.worktree === true ? "worktree" : root === home ? "home" : "ok",
		swept: repository === undefined ? [] : (await sweptIn(env, root, context)).slice(0, 50),
		configured: await there(".beads/metadata.json"),
		remote: origin === undefined ? "" : shownOf(origin),
		holds: held?.kind === "silent" ? "unknown" : held?.issues === true ? "issues" : "nothing",
		why: held?.kind === "silent" ? held.why : null,
		present,
		name: idNameOf(root),
	};
}

/** Sets up issues as `setUp` says; the files of the git commit it made. */
export async function setUp(
	site: Site,
	home: string,
	want: {
		readonly audience: "everyone" | "me";
		readonly agents: boolean;
		readonly name: string;
		readonly unseen: boolean;
	},
	context: Context,
): Promise<string[]> {
	const { env } = site;
	const start = await startOf(env, site.folder, home, context);
	const everyone = want.audience === "everyone";
	if (start.place === "home") throw refused("no issues in the home folder", messages.message("startHome"));
	if (start.place === "worktree") throw refused("a worktree is no place for them", messages.message("startWorktree"));
	if (start.swept.length > 0 && everyone && !start.configured)
		throw refused("uncommitted files", messages.message("startSwept", start.swept.join(", ")));
	if (start.holds === "unknown" && !want.unseen)
		throw refused("the remote didn't answer", messages.message("startUnknown", start.remote));
	const at = { ...site, folder: start.root };
	const args = ["init", "--non-interactive", "--skip-hooks"];
	if (!everyone) args.push("--stealth");
	if (!everyone || !want.agents) args.push("--skip-agents");
	if (start.holds !== "issues") args.push(`--prefix=${want.name}`);
	// A private setup looks at no remote by itself, and a history begun apart can't be joined later.
	else if (!everyone && start.origin !== undefined) args.push(`--remote=${bdAddress(start.origin)}`);
	const before = await headOf(env, start.root, context);
	const out = await write(at, start.configured ? ["bootstrap", "--yes"] : args, context, REMOTE_MS);
	if (out.exitCode !== 0) throw failed(wordsOf(out));
	return (await headOf(env, start.root, context)) === before ? [] : lastCommitFiles(env, start.root, context);
}

/** The project's own remote for bd; as written where it is of a form the pane doesn't take from people. */
function bdAddress(origin: string): string {
	const address = addressOf(origin);
	return typeof address === "string" ? origin : address.bd;
}

type Remote = { readonly name: string; readonly url: string };

/** The remote the issues are shared with: `origin`, else the first; none where they aren't. */
async function remoteOf(env: ExecutionEnv, folder: string, context: Context): Promise<Remote | undefined> {
	const out = await look(env, folder, ["dolt", "remote", "list", "--json"], context);
	if (out.exitCode !== 0) throw failed(wordsOf(out));
	const remotes = parsed(() => parseRemotes(out.stdout));
	return remotes.find((remote) => remote.name === "origin") ?? remotes[0];
}

/** What `remote` holds; one that is no git repository is taken to hold issues, as only bd can ask it. */
async function heldByRemote(env: ExecutionEnv, folder: string, remote: Remote, context: Context): Promise<Held> {
	const url = gitUrlOf(remote.url);
	return url === undefined ? { kind: "answered", issues: true, branches: true } : heldBy(env, folder, url, context);
}

export async function sharingOf(env: ExecutionEnv, folder: string, context: Context): Promise<Sharing> {
	const remote = await remoteOf(env, folder, context);
	if (remote === undefined) {
		const origin = await originOf(env, folder, context);
		const address = origin === undefined ? "invalid" : addressOf(origin);
		return { kind: "none", suggestion: typeof address === "string" ? "" : address.shown };
	}
	const shared = {
		kind: "remote",
		address: shownOf(remote.url),
		first: false,
		send: 0,
		get: 0,
		why: null,
	} as const;
	const held = await heldByRemote(env, folder, remote, context);
	// What waits to be sent is known without the remote.
	if (held.kind === "silent") return { ...shared, ...(await waitingIn(env, folder, context)), why: held.why };
	if (!held.issues) return { ...shared, first: true };
	// Not one of the reads: it fetches the remote's state, which bd refuses read only.
	const out = await bd(env, folder, ["--sandbox", "federation", "status", "--json"], context, REMOTE_MS);
	if (out.exitCode !== 0) throw failed(wordsOf(out));
	const standing = parsed(() => parseStanding(out.stdout, remote.name));
	if (standing === undefined) return shared;
	return { ...shared, ...standing.waiting, why: standing.error === "" ? null : whySilent(standing.error) };
}

/**
 * The changes waiting each way, counted from what is here: those to send always so, those to get as of the last time the
 * remote was asked. None where nothing was ever sent.
 */
export async function waitingIn(
	env: ExecutionEnv,
	folder: string,
	context: Context,
): Promise<{ readonly send: number; readonly get: number } | undefined> {
	const remote = await remoteOf(env, folder, context);
	if (remote === undefined) return undefined;
	// Read only, it counts and asks nobody.
	const out = await look(env, folder, ["federation", "status", "--json"], context);
	return out.exitCode === 0 ? parsed(() => parseStanding(out.stdout, remote.name))?.waiting : undefined;
}

/** Shares the issues through the repository people wrote as `written`, and sends them. */
export async function connect(site: Site, written: string, context: Context, step: Stepping = SILENT): Promise<Synced> {
	const { env, folder } = site;
	const address = addressOf(written);
	if (address === "secret") throw refused("a secret in the address", messages.message("addressSecret"));
	if (address === "invalid") throw refused("no git address", messages.message("addressInvalid"));
	if ((await remoteOf(env, folder, context)) !== undefined)
		throw refused("shared already", messages.message("alreadyShared"));
	const held = await heldBy(env, folder, address.git, context);
	if (held.kind === "silent") throw silent(held.why, address);
	if (!held.branches) throw refused("an empty repository", messages.message("remoteEmpty", address.shown));
	const added = await write(site, ["dolt", "remote", "add", "origin", address.bd], context);
	if (added.exitCode !== 0) throw failed(wordsOf(added));
	try {
		return await sync(site, { how: "both", publish: true, keep: undefined }, context, step);
	} catch (error) {
		// Left as it was found: a remote that never worked would only be in the way.
		await write(site, ["dolt", "remote", "remove", "origin"], context);
		throw error;
	}
}

export async function disconnect(site: Site, context: Context): Promise<void> {
	const remote = await remoteOf(site.env, site.folder, context);
	if (remote === undefined) return;
	const out = await write(site, ["dolt", "remote", "remove", remote.name], context);
	if (out.exitCode !== 0) throw failed(wordsOf(out));
}

function silent(why: "notFound" | "noAccess" | "offline" | "other", { shown }: { readonly shown: string }) {
	return refused(`${shown} didn't answer`, messages.message(why, shown));
}

/** Told where a sync is. */
export type Stepping = (step: Step) => void;

const SILENT: Stepping = () => {};

/** What a sync is asked: which way, whether a first send was agreed to, and whose side stands in a conflict. */
export type Wish = {
	readonly how: "both" | "get" | "send";
	readonly publish: boolean;
	readonly keep: "mine" | "theirs" | undefined;
};

/** Gets and sends as `wish` says (`Beads.sync`). */
export async function sync(site: Site, wish: Wish, context: Context, step: Stepping = SILENT): Promise<Synced> {
	const { env, folder } = site;
	const remote = await remoteOf(env, folder, context);
	if (remote === undefined) throw refused("not shared", messages.message("notShared"));
	const shown = { shown: shownOf(remote.url) };
	const held = await heldByRemote(env, folder, remote, context);
	if (held.kind === "silent") throw silent(held.why, shown);
	if (!held.branches) throw refused("an empty repository", messages.message("remoteEmpty", shown.shown));
	if (!held.issues) {
		if (wish.how === "get") return NOTHING_CAME;
		if (!wish.publish) throw refused("the first send wasn't agreed to", messages.message("notAgreed"));
		// bd's sync gets first, which fails where there is nothing to get.
		step("send");
		const sent = await write(site, ["dolt", "push"], context, REMOTE_MS);
		if (sent.exitCode !== 0) throw unsynced(sent, shown);
		return NOTHING_CAME;
	}
	step("compare");
	const theirs = `${remote.name}/${await branchOf(env, folder, context)}`;
	const before = await commitNow(env, folder, context);
	// What was changed here since the last sync: bd keeps the later of two changes and doesn't say which it dropped.
	const mine = await differences(env, folder, theirs, "HEAD", context);
	step(wish.how === "send" ? "send" : "get");
	if (wish.keep !== undefined) {
		const strategy = wish.keep === "mine" ? "ours" : "theirs";
		const merged = await write(site, ["vc", "merge", theirs, "--strategy", strategy, "--json"], context);
		if (merged.exitCode !== 0) throw unsynced(merged, shown);
	}
	const ran =
		wish.how === "both"
			? await write(site, ["sync", "--no-adopt", "--remote", remote.name], context, REMOTE_MS, (line) => {
					// It says what it does, a line each: `sync: pull (attempt 1/3)`.
					if (line.startsWith("sync: pull")) step("get");
					else if (line.startsWith("sync: recompute")) step("check");
					else if (line.startsWith("sync: push")) step("send");
				})
			: await write(site, ["dolt", wish.how === "get" ? "pull" : "push"], context, REMOTE_MS);
	if (ran.exitCode !== 0) {
		if (!isConflict(ran)) throw unsynced(ran, shown);
		const apart = await differences(env, folder, theirs, "HEAD", context);
		return {
			kind: "conflict",
			here: namesOf(apart, "added"),
			there: namesOf(apart, "removed"),
			different: namesOf(apart, "modified"),
		};
	}
	step("read");
	const came = await differences(env, folder, before, "HEAD", context);
	return {
		kind: "done",
		added: namesOf(came, "added"),
		changed: namesOf(came, "modified"),
		removed: namesOf(came, "removed"),
		replaced: replacedBy(mine, came).slice(0, NAMED_MAX),
	};
}

const NOTHING_CAME: Synced = { kind: "done", added: [], changed: [], removed: [], replaced: [] };

const isConflict = ({ stdout, stderr }: Output) => /"status":\s*"conflict"|merge conflict/i.test(stdout + stderr);

/** The refusal of a sync that failed, in the page's words where they are known. */
function unsynced(out: Output, remote: { readonly shown: string }) {
	const words = out.stderr + out.stdout;
	if (/no common ancestor/i.test(words))
		return refused("other issues there", messages.message("otherIssues", remote.shown));
	if (/non-fast-forward|rejected|retries exhausted|fetch first|behind/i.test(words) || out.exitCode === 3)
		return refused("others were sending too", messages.message("syncBusy"));
	const why = whySilent(words);
	return why === "other" ? failed(wordsOf(out)) : silent(why, remote);
}

async function branchOf(env: ExecutionEnv, folder: string, context: Context): Promise<string> {
	const out = await look(env, folder, ["vc", "status", "--json"], context);
	return (out.exitCode === 0 ? parsed(() => parseField(out.stdout, "branch")) : undefined) ?? "main";
}

async function commitNow(env: ExecutionEnv, folder: string, context: Context): Promise<string> {
	const out = await look(env, folder, ["vc", "status", "--json"], context);
	if (out.exitCode !== 0) throw failed(wordsOf(out));
	return parsed(() => parseField(out.stdout, "commit")) ?? "HEAD";
}

/** What differs from `from` to `to`; nothing where one isn't there yet (a remote never synced with). */
async function differences(
	env: ExecutionEnv,
	folder: string,
	from: string,
	to: string,
	context: Context,
): Promise<Difference[]> {
	const out = await look(env, folder, ["diff", from, to, "--json"], context);
	if (out.exitCode !== 0) {
		if (/branch not found/i.test(out.stdout + out.stderr)) return [];
		throw failed(wordsOf(out));
	}
	return parsed(() => parseDiff(out.stdout));
}

const namesOf = (differences: readonly Difference[], kind: Difference["kind"]): Named[] =>
	differences
		.filter((each) => each.kind === kind)
		.map(({ id, title }) => ({ id, title }))
		.slice(0, NAMED_MAX);

const FIELDS: readonly Field[] = ["title", "description", "status", "priority"];

/** The changes in `mine` (since the last sync) that `came` replaced with something else. */
export function replacedBy(mine: readonly Difference[], came: readonly Difference[]): Replaced[] {
	const byId = new Map(came.map((each) => [each.id, each]));
	return mine.flatMap(({ id, from, to }) => {
		const now = byId.get(id)?.to;
		if (from === undefined || to === undefined || now === undefined) return [];
		return FIELDS.filter((field) => from[field] !== to[field] && now[field] !== to[field]).map((field) => ({
			id,
			title: now.title,
			field,
			mine: to[field],
			now: now[field],
		}));
	});
}

/** Writes a replaced change back, unless the field changed again since. */
export async function putBack(site: Site, change: Replaced, context: Context): Promise<void> {
	const out = await look(site.env, site.folder, ["show", change.id, "--json"], context);
	if (out.exitCode !== 0) throw failed(wordsOf(out));
	const now = parsed(() => parseRevision(out.stdout));
	if (now === undefined || now.values[change.field] !== change.now)
		throw refused("changed again", messages.message("changedSince"));
	const args = ["update", change.id, `--${change.field}=${change.mine}`, `--if-revision=${now.revision}`];
	if (change.field === "description" && change.mine === "") args.push("--allow-empty-description");
	const written = await write(site, args, context);
	if (written.exitCode === 13) throw refused("changed again", messages.message("changedSince"));
	if (written.exitCode !== 0) throw failed(wordsOf(written));
}
