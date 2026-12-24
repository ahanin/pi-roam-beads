// `bd` on a machine, as the pane runs it: the program itself (no shell), read only and without its remote sync, bounded
// in time and output.
import { type Context, invalid, withCancel } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import type { IssuesRead, IssueTexts } from "./contract.ts";
import { messages } from "./messages.ts";
import { parseList, parseShow } from "./parse.ts";

const TIMEOUT_MS = 20_000;
const STDOUT_MAX = 64 * 1024 * 1024;
const STDERR_MAX = 8 * 1024;

type Output = { readonly exitCode: number; readonly stdout: string; readonly stderr: string };

async function run(env: ExecutionEnv, cwd: string, args: readonly string[], context: Context): Promise<Output> {
	const bounded = withCancel(context);
	const chunks: string[] = [];
	let size = 0;
	let stderr = "";
	const result = await env.exec(
		["bd", "--readonly", "--sandbox", ...args],
		{
			cwd,
			timeout: TIMEOUT_MS,
			env: { NO_COLOR: "1" },
			onOutput: (text, _context, info) => {
				if (info.stream === "stderr") {
					if (stderr.length < STDERR_MAX) stderr += text;
					return;
				}
				size += text.length;
				if (size > STDOUT_MAX) bounded.cancel(new Error("bd: output bound reached"));
				else chunks.push(text);
			},
		},
		bounded.context,
	);
	if (size > STDOUT_MAX) throw failed("its answer is too large");
	if (result.ok) return { exitCode: result.value.exitCode, stdout: chunks.join(""), stderr };
	context.abortSignal?.throwIfAborted();
	if (result.error.code === "spawn_error")
		throw invalid("args", "beads: bd is not installed", { message: messages.message("notInstalled") });
	throw failed(result.error.code === "timeout" ? "it took too long" : result.error.message);
}

/** Every issue of the database `folder` belongs to (bd looks above it, and a worktree's main checkout). */
export async function listIssues(env: ExecutionEnv, folder: string, context: Context): Promise<IssuesRead> {
	const out = await run(env, folder, ["list", "--all", "--flat", "--limit", "0", "--json"], context);
	if (out.exitCode === 0) return parsed(() => parseList(out.stdout));
	if (/no beads database found|no_beads_directory|no active beads workspace/i.test(out.stderr + out.stdout))
		return { kind: "none" };
	throw failed(wordsOf(out));
}

/** Issue `id`'s texts. */
export async function showIssue(env: ExecutionEnv, folder: string, id: string, context: Context): Promise<IssueTexts> {
	// An id starts with a letter or digit, so it is never read as an option.
	if (!/^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(id)) throw noIssue(id);
	const out = await run(env, folder, ["show", id, "--json"], context);
	if (out.exitCode !== 0) throw failed(wordsOf(out));
	const texts = parsed(() => parseShow(out.stdout));
	if (texts === undefined) throw noIssue(id);
	return texts;
}

function parsed<T>(read: () => T): T {
	try {
		return read();
	} catch (error) {
		throw failed(`its answer can't be read (${error instanceof Error ? error.message : String(error)})`);
	}
}

/** What a failed command said: its first line that is no warning. */
function wordsOf({ stderr, stdout, exitCode }: Output): string {
	const line = `${stderr}\n${stdout}`
		.split("\n")
		.map((each) => each.trim())
		.find((each) => each !== "" && !each.startsWith("Warning:"));
	return line?.slice(0, 500) ?? `exit code ${exitCode}`;
}

function failed(words: string) {
	return invalid("args", `beads: bd: ${words}`, { message: messages.message("failed", words) });
}

function noIssue(id: string) {
	return invalid("args", `beads: no issue ${id}`, { message: messages.message("noIssue", id) });
}
