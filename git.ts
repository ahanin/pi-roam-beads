// What the pane asks git: where a repository starts, what is staged, and what a remote holds. It changes nothing.
import { type Context, invalid } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import type { Unreachable } from "./contract.ts";
import { messages } from "./messages.ts";
import { type Output, run } from "./run.ts";

const LOCAL_MS = 15_000;
const REMOTE_MS = 30_000;

async function git(
	env: ExecutionEnv,
	cwd: string,
	args: readonly string[],
	context: Context,
	timeout = LOCAL_MS,
): Promise<Output> {
	const ran = await run(env, cwd, ["git", ...args], timeout, context);
	if (ran.kind === "ran") return ran;
	if (ran.kind === "missing")
		throw invalid("args", "beads: git is not installed", { message: messages.message("noGit") });
	// `large` only where a most is asked for.
	return { exitCode: 124, stdout: "", stderr: `timed out: ${ran.kind === "failed" ? ran.why : "too large"}` };
}

/** The repository `folder` is in: its top, and whether that is a worktree beside the main checkout; none outside one. */
export async function repositoryOf(
	env: ExecutionEnv,
	folder: string,
	context: Context,
): Promise<{ readonly top: string; readonly worktree: boolean } | undefined> {
	const args = ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-dir", "--git-common-dir"];
	const out = await git(env, folder, args, context);
	const [top, own, common] = out.stdout.split("\n");
	if (out.exitCode !== 0 || top === undefined || top === "") return undefined;
	return { top, worktree: own !== common };
}

/** Files bd's setup adds and commits whole, with whatever a person has changed in them. */
const COMMITTED = [".beads", ".gitignore", "AGENTS.md", "CLAUDE.md", ".agents", ".claude", ".codex", ".cursor"];

/** The person's uncommitted files that a commit bd makes would take along: all that is staged, and those it adds itself. */
export async function sweptIn(env: ExecutionEnv, top: string, context: Context): Promise<string[]> {
	const staged = await git(env, top, ["diff", "--cached", "--name-only", "-z"], context);
	const changed = await git(env, top, ["status", "--porcelain", "--no-renames", "-z", "--", ...COMMITTED], context);
	const names = (text: string) => text.split("\0").filter((each) => each !== "");
	return [...new Set([...names(staged.stdout), ...names(changed.stdout).map((each) => each.slice(3))])];
}

/** The last commit; none before the first. */
export async function headOf(env: ExecutionEnv, top: string, context: Context): Promise<string | undefined> {
	const out = await git(env, top, ["rev-parse", "--verify", "--quiet", "HEAD"], context);
	return out.exitCode === 0 ? out.stdout.trim() : undefined;
}

/** The files of the last commit. */
export async function lastCommitFiles(env: ExecutionEnv, top: string, context: Context): Promise<string[]> {
	const out = await git(env, top, ["show", "--name-only", "--format=", "--root", "HEAD"], context);
	return linesOf(out.stdout);
}

/** The address of the project's remote `origin`; none without one. */
export async function originOf(env: ExecutionEnv, folder: string, context: Context): Promise<string | undefined> {
	const out = await git(env, folder, ["remote", "get-url", "origin"], context);
	return out.exitCode === 0 ? out.stdout.trim() || undefined : undefined;
}

/** What a remote holds: whether issues, whether any branch; or why it didn't answer. */
export type Held =
	| { readonly kind: "answered"; readonly issues: boolean; readonly branches: boolean }
	| { readonly kind: "silent"; readonly why: Unreachable };

/** Asks the repository at `url` what it holds. */
export async function heldBy(env: ExecutionEnv, folder: string, url: string, context: Context): Promise<Held> {
	const out = await git(env, folder, ["ls-remote", "--", url], context, REMOTE_MS);
	if (out.exitCode !== 0) return { kind: "silent", why: whySilent(out.stderr) };
	const refs = linesOf(out.stdout).map((line) => line.split("\t")[1] ?? "");
	return {
		kind: "answered",
		issues: refs.includes("refs/dolt/data"),
		branches: refs.some((ref) => ref.startsWith("refs/heads/")),
	};
}

/** Why git got no answer, from its words. */
export function whySilent(words: string): Unreachable {
	if (
		/could not resolve|timed out|connection refused|unreachable|no route|failed to connect|couldn't connect/i.test(
			words,
		)
	)
		return "offline";
	if (
		/permission denied|authentication|could not read (username|password)|access denied|host key|403|401/i.test(words)
	)
		return "noAccess";
	if (/not found|does not exist|does not appear|could not be found/i.test(words)) return "notFound";
	return "other";
}

const linesOf = (text: string) => text.split("\n").filter((line) => line !== "");

/** Whether bd's settings lie in the project and git knows nothing of them: neither committed nor kept out of it. */
export async function unfinishedIn(env: ExecutionEnv, top: string, context: Context): Promise<boolean> {
	const out = await git(env, top, ["status", "--porcelain", "--", ".beads"], context);
	return out.exitCode === 0 && linesOf(out.stdout).includes("?? .beads/");
}

/** Commits bd's settings, and nothing else, whatever is staged. */
export async function commitSettings(env: ExecutionEnv, top: string, context: Context): Promise<void> {
	const added = await git(env, top, ["add", "--", ".beads"], context);
	const out =
		added.exitCode === 0
			? await git(env, top, ["commit", "-m", "Set up beads issue tracking", "--", ".beads"], context, REMOTE_MS)
			: added;
	if (out.exitCode === 0) return;
	const words = linesOf(out.stderr)[0] ?? linesOf(out.stdout)[0] ?? "";
	throw invalid("args", `beads: git: ${words}`, { message: messages.message("gitFailed", words) });
}
