// The one place that loads the active set, so another way of reading it replaces this alone. A store whose issues that
// aren't done fit one page is read whole, with bd's own lists of what is blocked and ready. A larger one first answers its
// most urgent page and what is under way or waits for a person; `completeRead` then reads it whole, behind the looks, and
// later looks read what changed.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { ask, askPage } from "./bd.ts";
import type { Category, Issue } from "./contract.ts";
import { RECENT_MS } from "./now.ts";
import { parseBlocked, parseCounts, parseEpics, parseReady, parseStatuses } from "./parse.ts";
import { bare, blockedAmong, issuesById, ROWS, standing, statusesOf } from "./rows.ts";

/** A first look at a large store reads these many rows of each: with their flags no more than 500. */
export const ACTIVE_PAGE = 125;
export const ATTENTION_MAX = 50;
/** The most issues that aren't done read behind the looks; past it the pane says how many it shows. */
export const ACTIVE_CAP = 20_000;
/** What one look reads of what changed lately. */
const CHANGED_MAX = 100;
/** How many of those closed lately are listed. */
const RECENT_MAX = 200;
/** The parents other than epics whose closed children are counted, each with a command of its own. */
const PARENTS_COUNTED = 20;
/** How far up done parents are read. */
const PARENT_STEPS = 8;

/** What a read of the issues left: the issues, by id, and what the next one needs of it. */
export type Listed = {
	/** What of the active set is read, what was closed lately, and what these name. */
	readonly issues: readonly Issue[];
	/** How many issues aren't done, read or not. */
	readonly total: number;
	/** All that aren't done are here. */
	readonly complete: boolean;
	/** The active set didn't fit a page when it was first read, so a look reads only where it changes. */
	readonly large?: boolean;
	/** More was closed lately than is listed. */
	readonly recentCut: boolean;
	/** More is under way or waits for a person than was read. */
	readonly attentionCut: boolean;
	/** What bd counts each status as. */
	readonly statuses?: ReadonlyMap<string, Category>;
};

/** A read of the issues that knows the statuses. */
type Read = Listed & { readonly statuses: ReadonlyMap<string, Category> };

/** A reading command's `--json` answer. */
type Run = <T>(args: readonly string[], parse: (json: string) => T) => Promise<T>;

const byId = (a: Issue, b: Issue) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const isDone = (issue: Issue) => issue.category === "done";

/** How many open children each parent in `issues` has. */
function openUnder(issues: readonly Issue[]): Map<string, number> {
	const open = new Map<string, number>();
	for (const issue of issues)
		if (!isDone(issue) && issue.parent !== null) open.set(issue.parent, (open.get(issue.parent) ?? 0) + 1);
	return open;
}

/** `issues`, all that are active among them, so of the children bd counts those not among them are done. */
function childrenDone(issues: readonly Issue[]): Issue[] {
	const open = openUnder(issues);
	return issues.map((issue) =>
		issue.childCount === 0
			? issue
			: { ...issue, childDone: Math.max(0, issue.childCount - (open.get(issue.id) ?? 0)) },
	);
}

const openArgs = (statuses: ReadonlyMap<string, Category>) => [
	"list",
	"--status",
	statusesOf(statuses, false).join(","),
	"--sort",
	"priority",
	...ROWS,
];

/** `rows` with bd's own lists of what is blocked and ready. */
async function asBdSays(run: Run, rows: readonly Issue[]): Promise<Issue[]> {
	const blockers = await run(["blocked"], parseBlocked);
	const ready = await run(["ready", "--limit", "0", "--brief"], parseReady);
	return rows.map((issue) => ({
		...issue,
		blockers: [...(blockers.get(issue.id) ?? [])],
		ready: ready.has(issue.id),
	}));
}

async function recentlyClosed(run: Run, statuses: ReadonlyMap<string, Category>): Promise<Issue[]> {
	const since = new Date(Date.now() - RECENT_MS).toISOString();
	const args = ["list", "--status", "closed", "--closed-after", since, "--sort", "closed", ...ROWS];
	return run([...args, "--limit", String(RECENT_MAX)], (json) => bare(json, statuses).issues);
}

/** The parents and blockers `issues` name that aren't among them, each step up; `known`: those held already. */
async function namedOutside(
	env: ExecutionEnv,
	folder: string,
	issues: readonly Issue[],
	known: ReadonlyMap<string, Issue>,
	statuses: ReadonlyMap<string, Category>,
	context: Context,
): Promise<Issue[]> {
	const held = new Set(issues.map((issue) => issue.id));
	const found: Issue[] = [];
	let from = issues;
	for (let step = 0; step < PARENT_STEPS; step++) {
		const named = from.flatMap((issue) => [...(issue.parent === null ? [] : [issue.parent]), ...issue.blockers]);
		const missing = [...new Set(named.filter((id) => !held.has(id)))];
		if (missing.length === 0) break;
		const above = missing.flatMap((id) => known.get(id) ?? []);
		const unknown = missing.filter((id) => !known.has(id));
		above.push(...(await issuesById(env, folder, unknown, statuses, context)).issues);
		for (const id of missing) held.add(id);
		found.push(...above);
		from = above;
	}
	return found;
}

/**
 * What a store read whole holds: `rows`, all its issues that aren't done, as bd says each stands, what was closed lately,
 * their done parents and how many children each epic has. `had`: what was read before; `again`: read what is done anew,
 * not only what left the active rows.
 */
async function whole(
	env: ExecutionEnv,
	folder: string,
	run: Run,
	statuses: ReadonlyMap<string, Category>,
	rows: readonly Issue[],
	had: Listed | undefined,
	again: boolean,
	context: Context,
): Promise<Read> {
	const active = await asBdSays(run, rows);
	const listed = new Set(active.map((issue) => issue.id));
	const hadDone = had?.issues.filter(isDone) ?? [];
	let { recentCut } = had ?? { recentCut: false };
	let done = hadDone.filter((issue) => !listed.has(issue.id));
	if (again) {
		const recent = await recentlyClosed(run, statuses);
		recentCut = recent.length === RECENT_MAX;
		done = recent.filter((issue) => !listed.has(issue.id));
	}
	const issues = [...active, ...done];
	const epics = issues.some((issue) => issue.type === "epic" && !isDone(issue))
		? await run(["epic", "status"], parseEpics)
		: undefined;
	// The done parents not closed lately. A first look leaves them to what follows it where it counted epics, so it takes
	// no more commands than it may.
	const known = new Map(again ? [] : hadDone.map((issue) => [issue.id, issue]));
	if (had !== undefined || epics === undefined)
		issues.push(...(await namedOutside(env, folder, issues, known, statuses, context)));
	const before = new Map(had?.issues.map((issue) => [issue.id, issue]));
	const counted = issues.map((issue) => ({
		...issue,
		childCount: epics?.get(issue.id) ?? before.get(issue.id)?.childCount ?? 0,
	}));
	return {
		issues: childrenDone(counted).sort(byId),
		total: active.length,
		complete: true,
		recentCut,
		attentionCut: false,
		statuses,
	};
}

/**
 * A look: the issues the pane works with, gates included, without their long texts, and how bd says each stands. `had`:
 * what was read before. A large store's first look reads a page of the most urgent and what is under way or waits for a
 * person; a later one reads that page and what changed lately. One command after another: bd lets one process at a time
 * into the database, and the agents' own calls wait too.
 */
export async function listIssues(env: ExecutionEnv, folder: string, context: Context, had?: Listed): Promise<Read> {
	const run: Run = (args, parse) => ask(env, folder, args, parse, context);
	const readStatuses = () => run(["statuses"], parseStatuses);
	let statuses = had?.statuses ?? (await readStatuses());
	const readPage = () =>
		askPage(env, folder, openArgs(statuses), ACTIVE_PAGE, (json) => bare(json, statuses), context);
	let page = await readPage();
	if (had?.large === true) return changedSince(env, folder, { ...had, statuses }, page.value, context);

	if (page.value.issues.length < page.limit) {
		const before = had?.issues.filter((issue) => !isDone(issue)) ?? [];
		const listed = new Set(page.value.issues.map((issue) => issue.id));
		const gone = before.filter((issue) => !listed.has(issue.id));
		const again = had === undefined || gone.length > 0;
		const read = await whole(env, folder, run, statuses, page.value.issues, had, again, context);
		// What left and wasn't closed was deleted, or has a status not known yet.
		const closed = new Set(read.issues.filter(isDone).map((issue) => issue.id));
		if (had === undefined || !gone.some((issue) => !closed.has(issue.id))) return read;
		const known = statusesOf(statuses, false).join(",");
		statuses = await readStatuses();
		if (statusesOf(statuses, false).join(",") === known) return read;
		page = await readPage();
		return whole(env, folder, run, statuses, page.value.issues, had, true, context);
	}

	let counts = await run(["count", "--by-status"], parseCounts);
	// A status the project got since it was last asked.
	if ([...counts.keys()].some((status) => !statuses.has(status))) {
		statuses = await readStatuses();
		page = await readPage();
		counts = await run(["count", "--by-status"], parseCounts);
	}
	// Under way, or waiting for a person: these show first however old they are.
	const wip = [...statuses].filter(([, category]) => category === "wip").map(([status]) => `status=${status}`);
	const attending = [
		`(${[...wip, "type=gate", "label=human"].join(" OR ")})`,
		...statusesOf(statuses, true).map((status) => `status!=${status}`),
	].join(" AND ");
	const attention = await askPage(
		env,
		folder,
		["query", attending, "--sort", "updated"],
		ATTENTION_MAX,
		(json) => bare(json, statuses),
		context,
	);
	const rows = upserted(page.value.issues, attention.value.issues);
	const deferred = new Set([...page.value.deferred, ...attention.value.deferred]);
	const blocked = await blockedAmong(
		env,
		folder,
		rows.map((issue) => issue.id),
		context,
	);
	return {
		issues: standing(rows, blocked, deferred, new Set()),
		total: statusesOf(statuses, false).reduce((sum, status) => sum + (counts.get(status) ?? 0), 0),
		complete: false,
		large: true,
		recentCut: false,
		attentionCut: attention.value.issues.length === attention.limit,
		statuses,
	};
}

/** `held` with `rows` in place of what it has of them; what bd counts apart of each is kept. */
function upserted(held: readonly Issue[], rows: readonly Issue[]): Issue[] {
	const issues = new Map(held.map((issue) => [issue.id, issue]));
	for (const row of rows) {
		const had = issues.get(row.id);
		issues.set(row.id, had === undefined ? row : { ...row, childCount: had.childCount, childDone: had.childDone });
	}
	return [...issues.values()].sort(byId);
}

/**
 * A later look at a large store: the first page, and whatever was changed since the latest change held, done issues too,
 * with their flags. What a change leaves no time on (a comment, a label, a relation, a deletion) comes with the read
 * behind it.
 */
async function changedSince(
	env: ExecutionEnv,
	folder: string,
	had: Read,
	page: { readonly issues: Issue[]; readonly deferred: ReadonlySet<string> },
	context: Context,
): Promise<Read> {
	const latest = had.issues.reduce((most, issue) => (issue.updated > most ? issue.updated : most), "");
	const since = new Date((Date.parse(latest) || 0) - 1_000).toISOString().replace(/\.\d+Z$/, "Z");
	const changed = await askPage(
		env,
		folder,
		["query", `updated>"${since}"`, "--all", "--sort", "updated"],
		CHANGED_MAX,
		(json) => bare(json, had.statuses),
		context,
	);
	const rows = upserted(page.issues, changed.value.issues);
	const blocked = await blockedAmong(
		env,
		folder,
		rows.filter((issue) => !isDone(issue)).map((issue) => issue.id),
		context,
	);
	const deferred = new Set([...page.deferred, ...changed.value.deferred]);
	const issues = upserted(had.issues, standing(rows, blocked, deferred, new Set()));
	if (!had.complete) return { ...had, issues };
	return { ...had, issues: childrenDone(issues), total: issues.filter((issue) => !isDone(issue)).length };
}

/**
 * What follows a look: all that isn't done in one list, with bd's own lists of what is blocked and ready, so it reads as
 * everything at once would, and never history. `between` is waited for before each command, and may end the read.
 * `most`: the most issues read; past it the set stays incomplete.
 */
export async function completeRead(
	env: ExecutionEnv,
	folder: string,
	had: Listed,
	between: () => Promise<void>,
	context: Context,
	most = ACTIVE_CAP,
): Promise<Listed> {
	const run: Run = async (args, parse) => {
		await between();
		return ask(env, folder, args, parse, context);
	};
	const statuses = await run(["statuses"], parseStatuses);
	const rows = await run([...openArgs(statuses), "--limit", String(most)], (json) => bare(json, statuses).issues);
	const read = await whole(env, folder, run, statuses, rows, had, true, context);
	const complete = rows.length < most;
	let { total } = read;
	if (!complete) {
		const counts = await run(["count", "--by-status"], parseCounts);
		total = statusesOf(statuses, false).reduce((sum, status) => sum + (counts.get(status) ?? 0), 0);
	}

	// Closed children of a parent that is no epic: bd says their number only for one parent at a time, so each is counted
	// once, and again when its open children change in number.
	const open = openUnder(read.issues);
	const before = new Map(had.issues.map((issue) => [issue.id, issue]));
	const counts = new Map<string, number>();
	const parents = read.issues.filter((issue) => !isDone(issue) && issue.type !== "epic" && open.has(issue.id));
	for (const { id } of parents.slice(0, PARENTS_COUNTED)) {
		const counted = before.get(id);
		if (counted !== undefined && counted.childCount - counted.childDone === open.get(id)) {
			counts.set(id, counted.childCount);
			continue;
		}
		const found = await run(["count", "--by-status", `--parent=${id}`], parseCounts);
		counts.set(
			id,
			[...found.values()].reduce((sum, count) => sum + count, 0),
		);
	}
	const issues = read.issues.map((issue) => {
		const childCount = counts.get(issue.id);
		return childCount === undefined ? issue : { ...issue, childCount };
	});
	return { ...read, issues: childrenDone(issues), large: had.large, complete, total };
}
