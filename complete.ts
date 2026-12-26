// What follows a look, one bd command at a time, while looks and writers go first: the rest of a large active set in
// bounded pages, what was closed lately and the done parents, which change without the active issues changing, and how many
// closed children parents have. Each step says how what is held changes. With `active.ts` the one place that loads the
// active set.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { doneParents, type Listed, listIssues, namedOutside, recentlyClosed, settled, upserted } from "./active.ts";
import { ask } from "./bd.ts";
import type { Category, Issue } from "./contract.ts";
import { activePage } from "./pages.ts";
import { parseCounts, parseEpics, parseStatuses } from "./parse.ts";
import { issuesById, statusesOf } from "./rows.ts";

/** How one step changes what is held. */
export type Update = (held: Listed) => Listed;

/** The rows of one page of the active set: with their flags no more than 500. */
export const SWEEP_PAGE = 250;
/** Past this many active issues the rest isn't read by itself, and the pane says how many it shows. */
export const ACTIVE_CAP = 20_000;
/** How many of those closed lately are listed. */
const RECENT_MOST = 500;
/** The parents other than epics whose closed children are counted, each with a command of its own. */
const PARENTS_COUNTED = 50;

const isDone = (issue: Issue) => issue.category === "done";

/**
 * Completes what `held` answers, which looks change meanwhile: what `touched` names they read since this began, and it
 * stands. `cap`: past this many active issues no further page is read.
 */
export async function* completion(
	env: ExecutionEnv,
	folder: string,
	held: () => Listed,
	touched: ReadonlySet<string>,
	context: Context,
	cap = ACTIVE_CAP,
): AsyncGenerator<Update, void> {
	const run = <T>(args: readonly string[], parse: (json: string) => T) => ask(env, folder, args, parse, context);
	let statuses: ReadonlyMap<string, Category> = held().statuses ?? (await run(["statuses"], parseStatuses));
	const counts = await run(["count", "--by-status"], parseCounts);
	const sum = (names: readonly string[]) => names.reduce((all, name) => all + (counts.get(name) ?? 0), 0);
	const closed = sum(statusesOf(statuses, true));
	// A status the project got since it was last asked: what has it wasn't listed.
	const unknown = [...counts.keys()].some((status) => !statuses.has(status));
	if (unknown) {
		statuses = await run(["statuses"], parseStatuses);
		if (held().large !== true) {
			const read = await listIssues(env, folder, context);
			yield () => read;
		}
	}

	let complete = true;
	if (held().large === true) {
		const total = sum(statusesOf(statuses, false));
		yield (now) => ({ ...now, statuses, total: now.complete ? now.total : total });
		const seen = new Set<string>();
		let cursor: string | undefined;
		let above = "";
		do {
			const page = await activePage(env, folder, cursor, statuses, SWEEP_PAGE, context);
			for (const issue of page.issues) seen.add(issue.id);
			const rows = page.issues.filter((issue) => !touched.has(issue.id));
			const until = above;
			// Made between this page's last and the one before's, and not on it: deleted or done since.
			const gone = (issue: Issue) =>
				!isDone(issue) &&
				page.oldest !== "" &&
				issue.created > page.oldest &&
				(until === "" || issue.created < until) &&
				!seen.has(issue.id) &&
				!touched.has(issue.id);
			yield (now) => ({
				...now,
				off: [...new Set([...(now.off ?? []), ...page.off])],
				issues: upserted(
					now.issues.filter((issue) => !gone(issue)),
					rows,
				),
			});
			above = page.oldest;
			cursor = page.next;
			complete = cursor === undefined;
		} while (!complete && seen.size < cap);
		if (complete) {
			yield (now) => ({
				...now,
				issues: now.issues.filter((issue) => isDone(issue) || seen.has(issue.id) || touched.has(issue.id)),
			});
		}
	}

	// What is done changes without any active row changing: comments, labels and texts leave no time behind.
	const recent =
		closed === 0 ? { issues: [], cut: false } : await recentlyClosed(env, folder, RECENT_MOST, statuses, context);
	yield (now) => {
		const open = now.issues.filter((issue) => !isDone(issue));
		const listed = new Set(open.map((issue) => issue.id));
		const before = new Map(now.issues.map((issue) => [issue.id, issue]));
		const done = recent.issues
			.filter((issue) => !listed.has(issue.id))
			.map((issue) => ({ ...issue, childCount: before.get(issue.id)?.childCount ?? 0 }));
		const lately = new Set(done.map((issue) => issue.id));
		// The done parents are read below; until then they stay.
		const parents = new Set(open.flatMap((issue) => issue.parent ?? []));
		const kept = now.issues.filter((issue) => isDone(issue) && !lately.has(issue.id) && parents.has(issue.id));
		return { ...now, recentCut: recent.cut, issues: upserted([], [...open, ...done, ...kept]) };
	};

	// What the active issues name outside them: done parents, and done blockers, which then block no more.
	const open = held().issues.filter((issue) => !isDone(issue));
	const lately = held().issues.filter(isDone);
	const fresh = new Set(recent.issues.map((issue) => issue.id));
	const parents = await doneParents(env, folder, [...open, ...recent.issues], new Map(), statuses, context);
	const there = new Set([...open, ...recent.issues, ...parents].map((issue) => issue.id));
	const blockers = complete ? namedOutside(open).filter((id) => !there.has(id)) : [];
	const found = (await issuesById(env, folder, blockers, statuses, context)).issues.filter(isDone);
	const outside = [...parents, ...found];
	const named = new Set(outside.map((issue) => issue.id));
	yield (now) => ({
		...now,
		issues: upserted(
			now.issues.filter(
				(issue) => !isDone(issue) || fresh.has(issue.id) || named.has(issue.id) || !lately.includes(issue),
			),
			outside,
		),
	});

	yield* counted(env, folder, held, closed, context);

	yield (now) => {
		const issues = settled(now.issues, new Set(now.off), complete);
		const active = issues.filter((issue) => !isDone(issue)).length;
		return {
			...now,
			issues,
			statuses,
			complete,
			total: complete ? active : now.total,
			attentionCut: complete ? false : now.attentionCut,
			counted: closed,
		};
	};
}

/**
 * How many children each parent has, done ones too: bd says it of all open epics at once, of another parent with a count
 * of its own, which is kept while neither its open children nor the closed issues have changed in number.
 */
async function* counted(
	env: ExecutionEnv,
	folder: string,
	held: () => Listed,
	closed: number,
	context: Context,
): AsyncGenerator<Update, void> {
	const open = new Map<string, number>();
	for (const issue of held().issues)
		if (!isDone(issue) && issue.parent !== null) open.set(issue.parent, (open.get(issue.parent) ?? 0) + 1);
	const counts = new Map<string, number>();
	const set: Update = (now) => ({
		...now,
		issues: now.issues.map((issue) => {
			const childCount = counts.get(issue.id);
			if (childCount === undefined) return issue;
			const childDone = Math.max(0, childCount - (open.get(issue.id) ?? 0));
			return { ...issue, childCount, childDone };
		}),
	});
	if (held().large === true && held().issues.some((issue) => issue.type === "epic" || issue.parent !== null)) {
		const epics = await ask(env, folder, ["epic", "status"], parseEpics, context);
		for (const [id, { children }] of epics) counts.set(id, children);
		// An epic nothing held names is read too: it is one of the streams.
		const missing = [...epics.keys()].filter((id) => !held().issues.some((issue) => issue.id === id));
		const found = (await issuesById(env, folder, missing, held().statuses!, context)).issues;
		yield (now) => set({ ...now, issues: upserted(now.issues, found) });
	}
	const others = held()
		.issues.filter((issue) => !isDone(issue) && issue.type !== "epic" && open.has(issue.id))
		.filter((issue) => held().counted !== closed || issue.childCount - issue.childDone !== (open.get(issue.id) ?? 0))
		.slice(0, PARENTS_COUNTED);
	for (const { id } of others) {
		const found = await ask(env, folder, ["count", "--by-status", `--parent=${id}`], parseCounts, context);
		counts.set(
			id,
			[...found.values()].reduce((sum, count) => sum + count, 0),
		);
		yield set;
	}
}

/** Completes `listed` to the end, where nothing looks meanwhile. */
export async function completed(env: ExecutionEnv, folder: string, listed: Listed, context: Context): Promise<Listed> {
	let now = listed;
	for await (const update of completion(env, folder, () => now, new Set(), context)) now = update(now);
	return now;
}
