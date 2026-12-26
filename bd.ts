// `bd` on a machine, as the pane runs it, and its reads: read only and without its remote sync.
import { type Context, invalid } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import type { IssueTexts } from "./contract.ts";
import { messages } from "./messages.ts";
import { parseField, parseShow } from "./parse.ts";
import { type Output, run } from "./run.ts";

const READ_MS = 20_000;

/** bd on a read: it can change nothing and contacts nobody. */
export const READING = ["--readonly", "--sandbox"] as const;

const NO_DATABASE = /no beads database found|no_beads_directory|no active beads workspace/i;

/** Runs `bd <args>` in `cwd`; its answer whatever it is, refused where bd isn't installed or doesn't end. */
export async function bd(
	env: ExecutionEnv,
	cwd: string,
	args: readonly string[],
	context: Context,
	timeout = READ_MS,
	onLine?: (line: string) => void,
): Promise<Output> {
	const ran = await run(env, cwd, ["bd", ...args], timeout, context, onLine);
	if (ran.kind === "ran") return ran;
	if (ran.kind === "missing") throw notInstalled();
	// Only where a most is asked for.
	throw failed(ran.kind === "failed" ? ran.why : "its answer is too large");
}

/** Whether bd is there to run. */
export async function installed(env: ExecutionEnv, cwd: string, context: Context): Promise<boolean> {
	return (await run(env, cwd, ["bd", "version"], READ_MS, context)).kind !== "missing";
}

const read = (env: ExecutionEnv, cwd: string, args: readonly string[], context: Context) =>
	bd(env, cwd, [...READING, ...args], context);

/** A reading command's `--json` answer, as `parse` reads it. */
export async function ask<T>(
	env: ExecutionEnv,
	folder: string,
	args: readonly string[],
	parse: (json: string) => T,
	context: Context,
): Promise<T> {
	const out = await read(env, folder, [...args, "--json"], context);
	if (out.exitCode !== 0) throw failed(wordsOf(out));
	return parsed(() => parse(out.stdout));
}

/** The most bytes of one page of issues: rows can have any number of relations, so their number bounds nothing. */
export const PAGE_BYTES = 384 * 1024;

/** The fewest a page is cut to for its bytes. */
const ROWS_LEAST = 10;

/**
 * As `ask`, for a command that takes `--limit`: an answer past `PAGE_BYTES` is ended there and asked for again with half
 * as many. `limit`: how many were asked for in the end.
 */
export async function askPage<T>(
	env: ExecutionEnv,
	folder: string,
	args: readonly string[],
	limit: number,
	parse: (json: string) => T,
	context: Context,
): Promise<{ readonly value: T; readonly limit: number }> {
	for (let rows = limit; ; rows = Math.max(ROWS_LEAST, Math.floor(rows / 2))) {
		const argv = ["bd", ...READING, ...args, "--limit", String(rows), "--json"];
		const max = rows <= ROWS_LEAST ? undefined : PAGE_BYTES;
		const ran = await run(env, folder, argv, READ_MS, context, undefined, max);
		if (ran.kind === "large") continue;
		if (ran.kind === "missing") throw notInstalled();
		if (ran.kind === "failed") throw failed(ran.why);
		if (ran.exitCode !== 0) throw failed(wordsOf(ran));
		return { value: parsed(() => parse(ran.stdout)), limit: rows };
	}
}

/** The database `folder` belongs to (bd looks above it, and a worktree's main checkout); none where there is none. */
export async function databaseOf(env: ExecutionEnv, folder: string, context: Context): Promise<string | undefined> {
	const out = await read(env, folder, ["where", "--json"], context);
	// A clone may hold bd's settings and no database yet: bd then answers without its path.
	if (out.exitCode === 0) return parsed(() => parseField(out.stdout, "database_path"));
	if (NO_DATABASE.test(out.stderr + out.stdout)) return undefined;
	throw failed(wordsOf(out));
}

/**
 * The database's last commit, a cheap read that no reading changes; none where bd can't say. A project that has bd commit
 * later (`dolt.auto-commit`) changes before it does.
 */
export async function commitOf(env: ExecutionEnv, folder: string, context: Context): Promise<string | undefined> {
	const out = await read(env, folder, ["vc", "status", "--json"], context);
	return out.exitCode === 0 ? parsed(() => parseField(out.stdout, "commit")) : undefined;
}

/** Issue `id`'s texts. */
export async function showIssue(env: ExecutionEnv, folder: string, id: string, context: Context): Promise<IssueTexts> {
	// An id starts with a letter or digit, so it is never read as an option.
	if (!ID.test(id)) throw noIssue(id);
	const out = await read(env, folder, ["show", id, "--include-comments", "--json"], context);
	if (out.exitCode !== 0) throw failed(wordsOf(out));
	const texts = parsed(() => parseShow(out.stdout));
	if (texts === undefined) throw noIssue(id);
	return texts;
}

export function parsed<T>(read: () => T): T {
	try {
		return read();
	} catch (error) {
		throw failed(`its answer can't be read (${error instanceof Error ? error.message : String(error)})`);
	}
}

/** What a failed command said: its first line that is no warning. */
export function wordsOf({ stderr, stdout, exitCode }: Output): string {
	const line = `${stderr}\n${stdout}`
		.split("\n")
		.map((each) => each.trim())
		.find((each) => each !== "" && !each.startsWith("Warning:"));
	return line?.slice(0, 500) ?? `exit code ${exitCode}`;
}

export function failed(words: string) {
	return invalid("args", `beads: bd: ${words}`, { message: messages.message("failed", words) });
}

const notInstalled = () => invalid("args", "beads: bd is not installed", { message: messages.message("notInstalled") });

/** An id as bd writes it: never read as an option, or as two. */
export const ID = /^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u;

export function noIssue(id: string) {
	return invalid("args", `beads: no issue ${id}`, { message: messages.message("noIssue", id) });
}
