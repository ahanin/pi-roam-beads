// What the reads of issues share: rows as `bd list` gives them, and how each stands.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { ask, ID } from "./bd.ts";
import type { Category, Issue } from "./contract.ts";
import { parseList } from "./parse.ts";

export const ROWS = ["--flat", "--brief", "--include-gates"] as const;

/** The issues one command is asked for by id. */
const IDS_BATCH = 200;

/** How far up done parents are read. */
export const PARENT_STEPS = 8;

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

/** Types bd never offers as work to start. */
const NOT_WORK = new Set(["gate", "molecule", "message", "merge-request", "convoy"]);

/**
 * `issues` standing with what blocks each (`blockers`, as `bd blocked` says), and ready as `bd ready` has it, without
 * asking it for its list too: open, not blocked, work, and neither it nor its parent put off past now (`deferred`).
 */
export function standing(
	issues: readonly Issue[],
	blockers: ReadonlyMap<string, readonly string[]>,
	deferred: ReadonlySet<string>,
): Issue[] {
	return issues.map((issue) => {
		if (issue.category === "done") return issue;
		const ready =
			issue.category === "active" &&
			!blockers.has(issue.id) &&
			!NOT_WORK.has(issue.type) &&
			!deferred.has(issue.id) &&
			!deferred.has(issue.parent ?? "");
		return { ...issue, blockers: [...(blockers.get(issue.id) ?? [])], ready };
	});
}
