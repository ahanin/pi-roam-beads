// The one place that loads the active set, so another way of reading it replaces this alone: all that isn't done in one
// list, what was closed lately and the done issues these name, and never the rest of history (`pages.ts`). One command
// after another: bd lets one process at a time into the database, and the agents' own calls wait too.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { ask } from "./bd.ts";
import type { Category, Issue } from "./contract.ts";
import { RECENT_MS } from "./now.ts";
import { parseBlocked, parseEpics, parseStatuses } from "./parse.ts";
import { bare, issuesById, PARENT_STEPS, ROWS, standing, statusesOf } from "./rows.ts";
import { isClosed } from "./tree.ts";

/** The ids one command is asked for beside what was closed lately; more are asked for by themselves. */
const IDS_BESIDE = 200;

/** What a read of the issues left: the issues, by id, and what the next one needs of it. */
export type Listed = {
	/** What isn't done, what was closed lately, and the done parents and blockers of these. */
	readonly issues: readonly Issue[];
	/** What bd counts each status as. */
	readonly statuses?: ReadonlyMap<string, Category>;
};

const byId = (a: Issue, b: Issue) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The parents and blockers `issues` name that aren't among those `held`. */
const namedBy = (issues: readonly Issue[], held: ReadonlySet<string>) => [
	...new Set(
		issues
			.flatMap((issue) => [...(issue.parent === null ? [] : [issue.parent]), ...issue.blockers])
			.filter((id) => !held.has(id)),
	),
];

/**
 * The issues the pane works with, gates included, without their long texts, and how bd says each stands. `had`: what the
 * read before left, for the statuses and the done parents; none to ask for them again.
 */
export async function listIssues(
	env: ExecutionEnv,
	folder: string,
	context: Context,
	had?: Listed,
): Promise<Listed & { readonly statuses: ReadonlyMap<string, Category> }> {
	const run = <T>(args: readonly string[], parse: (json: string) => T) => ask(env, folder, args, parse, context);
	const readStatuses = () => run(["statuses"], parseStatuses);
	const statuses = had?.statuses ?? (await readStatuses());
	const open = statusesOf(statuses, false).join(",");
	const listed = await run(["list", "--status", open, "--limit", "0", ...ROWS], (json) => bare(json, statuses));
	const blockers = await run(["blocked"], parseBlocked);
	const active = standing(listed.issues, blockers, listed.deferred);
	const epics = active.some((issue) => issue.type === "epic") ? await run(["epic", "status"], parseEpics) : undefined;

	// What was closed lately and the done issues the open ones name, in one command.
	const held = new Set(active.map((issue) => issue.id));
	const named = namedBy(active, held).filter((id) => !id.startsWith("external:"));
	// And the parents above these, as far as the read before knows them, so no level takes a command of its own.
	const known = new Map(had?.issues.map((issue) => [issue.id, issue.parent]));
	for (const id of named) {
		const parent = known.get(id) ?? null;
		if (parent !== null && !held.has(parent) && !named.includes(parent)) named.push(parent);
	}
	const beside = named.slice(0, IDS_BESIDE);
	const since = new Date(Date.now() - RECENT_MS).toISOString().replace(/\.\d+Z$/, "Z");
	const lately = `(status=closed AND closed>"${since}")`;
	const query = [lately, ...beside.map((id) => `id="${id}"`)].join(" OR ");
	const found = await run(["query", query, "--all", "--limit", "0"], (json) => bare(json, statuses).issues);
	const done = found.filter((issue) => !held.has(issue.id));
	for (const issue of done) held.add(issue.id);
	// Named ones past one command's ids, and the parents of the done ones, each step up.
	let above = [...named.slice(IDS_BESIDE), ...namedBy(done, held)];
	for (let step = 0; step < PARENT_STEPS && above.length > 0; step++) {
		const { issues } = await issuesById(env, folder, above, statuses, context);
		for (const id of above) held.add(id);
		done.push(...issues);
		above = namedBy(issues, held);
	}

	// What left and isn't closed was deleted, or has a status the project got since it was asked.
	const before = had?.issues.filter((issue) => !isClosed(issue)) ?? [];
	const gone = before.filter((issue) => !held.has(issue.id));
	if (gone.length > 0 && statusesOf(await readStatuses(), false).join(",") !== open)
		return listIssues(env, folder, context);

	const issues = [...active, ...done].map((issue) => ({ ...issue, childCount: epics?.get(issue.id) ?? 0 }));
	return { issues: issues.sort(byId), statuses };
}
