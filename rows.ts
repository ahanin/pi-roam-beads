// What the reads of issues share: rows as `bd list` gives them, what bd counts as blocked among some of them, and how
// each then stands.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { ask, failed, ID, parsed, READING, wordsOf } from "./bd.ts";
import type { Category, Issue } from "./contract.ts";
import { parseBlocked, parseFlags, parseList } from "./parse.ts";
import { run } from "./run.ts";

export const ROWS = ["--flat", "--brief", "--include-gates"] as const;

/** The issues one command is asked for by id. */
const IDS_BATCH = 200;

/** Without its statuses, bd's own done one. */
export const DONE_ALONE: ReadonlyMap<string, Category> = new Map([["closed", "done"]]);

export const statusesOf = (statuses: ReadonlyMap<string, Category>, done: boolean): string[] =>
	[...statuses].filter(([, category]) => (category === "done") === done).map(([name]) => name);

/** The rows of bd's answer, not yet said to be blocked or ready. */
export const bare = (json: string, categories: ReadonlyMap<string, Category>) =>
	parseList(json, { categories, blockers: new Map(), ready: new Set() });

/** The issues of `ids` there are, done ones too. */
export async function issuesById(
	env: ExecutionEnv,
	folder: string,
	ids: readonly string[],
	categories: ReadonlyMap<string, Category>,
	context: Context,
): Promise<{ readonly issues: Issue[]; readonly deferred: ReadonlySet<string> }> {
	const wanted = ids.filter((id) => ID.test(id));
	const issues: Issue[] = [];
	const deferred: string[] = [];
	for (let at = 0; at < wanted.length; at += IDS_BATCH) {
		const batch = wanted.slice(at, at + IDS_BATCH).join(",");
		const args = ["list", "--all", "--id", batch, "--limit", "0", ...ROWS];
		const read = await ask(env, folder, args, (json) => bare(json, categories), context);
		issues.push(...read.issues);
		deferred.push(...read.deferred);
	}
	return { issues, deferred: new Set(deferred) };
}

/**
 * Passes the ids on to `bd blocked --flags`, which reads them from its input, and a command is given none: a shell that
 * splits its argument does. Ids hold nothing a shell would read another way (`ID`).
 */
const PIPE = 'ids=$1; shift; printf "%s\\n" $ids | "$@"';

/** Which of `ids` bd counts as blocked. Where there is no shell, from the list of all that is blocked. */
export async function blockedAmong(
	env: ExecutionEnv,
	folder: string,
	ids: readonly string[],
	context: Context,
): Promise<ReadonlySet<string>> {
	const wanted = ids.filter((id) => ID.test(id));
	if (wanted.length === 0) return new Set();
	const argv = ["sh", "-c", PIPE, "sh", wanted.join(" "), "bd", ...READING, "blocked", "--flags", "--json"];
	const out = await run(env, folder, argv, 20_000, context);
	if (out.kind === "missing") return new Set((await ask(env, folder, ["blocked"], parseBlocked, context)).keys());
	if (out.kind !== "ran") throw failed(out.kind === "failed" ? out.why : "its answer is too large");
	if (out.exitCode !== 0) throw failed(wordsOf(out));
	return parsed(() => parseFlags(out.stdout));
}

const BLOCKS = new Set(["blocks", "conditional-blocks", "waits-for"]);

/** Types bd never offers as work to start. */
const NOT_WORK = new Set(["gate", "molecule", "message", "merge-request", "convoy"]);

/**
 * `issues` standing as bd says of each whether it is blocked (`blocked`), without its lists of what blocks and what is
 * ready, which have no bound: what blocks one are its own blocking relations, but to what `closed` holds, and else its
 * parent, as bd says of a child of a blocked issue; it is ready where it is open, not blocked, not put off and work.
 */
export function standing(
	issues: readonly Issue[],
	blocked: ReadonlySet<string>,
	deferred: ReadonlySet<string>,
	closed: ReadonlySet<string>,
): Issue[] {
	return issues.map((issue) => {
		if (issue.category === "done") return issue;
		const own = blocked.has(issue.id)
			? issue.links.filter((link) => BLOCKS.has(link.type) && !closed.has(link.to)).map((link) => link.to)
			: [];
		const blockers = own.length === 0 && blocked.has(issue.id) && issue.parent !== null ? [issue.parent] : own;
		const ready =
			issue.category === "active" && !blocked.has(issue.id) && !deferred.has(issue.id) && !NOT_WORK.has(issue.type);
		return { ...issue, blockers, ready };
	});
}
