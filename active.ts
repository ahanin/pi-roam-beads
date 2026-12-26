// The one place that loads the active set, so another way of reading it replaces this alone. A store whose issues that
// aren't done fit one page is read whole, with bd's own lists of what is blocked and ready. A larger one is read as its
// newest page, what is under way or waits for a person, and what these name outside; the rest is read on demand
// (`pages.ts`), and what counts all of them comes from bd's counts.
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
/** What one look reads of what changed lately. */
const CHANGED_MAX = 100;
/** How many of those closed lately a look reads. */
const RECENT_WHOLE_MAX = 200;

/** How far up done parents are read in a store read whole. */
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
	/** How many were closed when closed children were last counted. */
	readonly counted?: number;
	/** The ids put off past the time they were read; what is under them isn't ready. */
	readonly off?: readonly string[];
	/** What bd counts each status as. */
	readonly statuses?: ReadonlyMap<string, Category>;
};

const byId_ = (a: Issue, b: Issue) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const isDone = (issue: Issue) => issue.category === "done";

/** What a read of `issues` names that isn't among them: parents, and what blocks. */
export function namedOutside(issues: readonly Issue[]): string[] {
	const held = new Set(issues.map((issue) => issue.id));
	const named = issues.flatMap((issue) => [...(issue.parent === null ? [] : [issue.parent]), ...issue.blockers]);
	return [...new Set(named.filter((id) => !held.has(id)))];
}

/**
 * `issues`, all that are active among them or not yet, standing as what they say of each other allows: nothing done blocks,
 * but a done status of the project's own, as bd has it; what has only done blockers left is blocked by its parent, as it
 * is flagged; what is under an issue put off isn't ready. `complete`: all active are here, so of the children bd counts
 * those not among them are done.
 */
export function settled(issues: readonly Issue[], off: ReadonlySet<string>, complete: boolean): Issue[] {
	const byId = new Map(issues.map((issue) => [issue.id, issue]));
	const open = new Map<string, number>();
	for (const issue of issues)
		if (!isDone(issue) && issue.parent !== null) open.set(issue.parent, (open.get(issue.parent) ?? 0) + 1);
	const putOff = (issue: Issue) => {
		const seen = new Set<string>();
		for (let at = issue.parent; at !== null && !seen.has(at); at = byId.get(at)?.parent ?? null) {
			seen.add(at);
			if (off.has(at)) return true;
		}
		return false;
	};
	return issues.map((issue) => {
		let blockers = issue.blockers.filter((id) => byId.get(id)?.status !== "closed");
		if (blockers.length === 0 && issue.blockers.length > 0 && issue.parent !== null) blockers = [issue.parent];
		const childDone =
			complete && issue.childCount > 0 ? Math.max(0, issue.childCount - (open.get(issue.id) ?? 0)) : issue.childDone;
		return { ...issue, blockers, ready: issue.ready && !putOff(issue), childDone };
	});
}

/** `held` with `rows` in place of what it has of them; what bd counts apart of each is kept. */
export function upserted(held: readonly Issue[], rows: readonly Issue[]): Issue[] {
	const byId = new Map(held.map((issue) => [issue.id, issue]));
	for (const row of rows) {
		const had = byId.get(row.id);
		byId.set(row.id, had === undefined ? row : { ...row, childCount: had.childCount, childDone: had.childDone });
	}
	return [...byId.values()].sort(byId_);
}

/** bd's own lists of what is blocked and ready, which a store read whole takes. */
async function readWhole(env: ExecutionEnv, folder: string, rows: readonly Issue[], context: Context) {
	const blockers = await ask(env, folder, ["blocked"], parseBlocked, context);
	const ready = await ask(env, folder, ["ready", "--limit", "0", "--brief"], parseReady, context);
	return rows.map((issue) => ({
		...issue,
		blockers: [...(blockers.get(issue.id) ?? [])],
		ready: ready.has(issue.id),
	}));
}

export const openArgs = (statuses: ReadonlyMap<string, Category>) => [
	"list",
	"--status",
	statusesOf(statuses, false).join(","),
	"--sort",
	"priority",
	...ROWS,
];

export async function recentlyClosed(
	env: ExecutionEnv,
	folder: string,
	most: number,
	statuses: ReadonlyMap<string, Category>,
	context: Context,
): Promise<{ readonly issues: Issue[]; readonly cut: boolean }> {
	const since = new Date(Date.now() - RECENT_MS).toISOString();
	const args = ["list", "--status", "closed", "--closed-after", since, "--sort", "closed", ...ROWS];
	const read = await askPage(env, folder, args, most, (json) => bare(json, statuses).issues, context);
	return { issues: read.value, cut: read.value.length === read.limit };
}

/** The done parents of `issues` that aren't among them, each step up; `known`: those held already. */
export async function doneParents(
	env: ExecutionEnv,
	folder: string,
	issues: readonly Issue[],
	known: ReadonlyMap<string, Issue>,
	statuses: ReadonlyMap<string, Category>,
	context: Context,
): Promise<Issue[]> {
	const held = new Set(issues.map((issue) => issue.id));
	const found: Issue[] = [];
	let children = issues;
	for (let step = 0; step < PARENT_STEPS; step++) {
		const missing = [
			...new Set(children.flatMap((issue) => (issue.parent === null || held.has(issue.parent) ? [] : issue.parent))),
		];
		if (missing.length === 0) break;
		const above = missing.flatMap((id) => known.get(id) ?? []);
		const unknown = missing.filter((id) => !known.has(id));
		above.push(...(await issuesById(env, folder, unknown, statuses, context)).issues);
		for (const issue of above) held.add(issue.id);
		found.push(...above);
		children = above;
	}
	return found;
}

/**
 * A look: the issues the pane works with, gates included, without their long texts, and how bd says each stands. `had`:
 * what was read before. A large store's first look reads a page of the most urgent and what is under way or waits for a
 * person; a later one reads the first page and what changed lately. The rest is read behind these (`complete.ts`). One
 * command after another: bd lets one process at a time into the database, and the agents' own calls wait too.
 */
export async function listIssues(
	env: ExecutionEnv,
	folder: string,
	context: Context,
	had?: Listed,
): Promise<Listed & { readonly statuses: ReadonlyMap<string, Category> }> {
	const run = <T>(args: readonly string[], parse: (json: string) => T) => ask(env, folder, args, parse, context);
	const readStatuses = () => run(["statuses"], parseStatuses);
	let statuses = had?.statuses ?? (await readStatuses());
	const readPage = () =>
		askPage(env, folder, openArgs(statuses), ACTIVE_PAGE, (json) => bare(json, statuses), context);
	if (had?.large === true) return changedSince(env, folder, { ...had, statuses }, (await readPage()).value, context);

	let page = await readPage();
	if (page.value.issues.length < page.limit) {
		let active = await readWhole(env, folder, page.value.issues, context);
		const before = had?.issues.filter((issue) => !isDone(issue)) ?? [];
		const listed = new Set(active.map((issue) => issue.id));
		const gone = before.filter((issue) => !listed.has(issue.id));
		const again = had === undefined || gone.length > 0;
		const hadDone = had?.issues.filter(isDone) ?? [];
		let { recentCut } = had ?? { recentCut: false };
		let done = hadDone.filter((issue) => !listed.has(issue.id));
		if (again) {
			const recent = await recentlyClosed(env, folder, RECENT_WHOLE_MAX, statuses, context);
			recentCut = recent.cut;
			done = recent.issues.filter((issue) => !listed.has(issue.id));
			// What left and wasn't closed was deleted, or has a status not known yet.
			const closed = new Set(done.map((issue) => issue.id));
			if (had !== undefined && gone.some((issue) => !closed.has(issue.id))) {
				const known = statusesOf(statuses, false).join(",");
				statuses = await readStatuses();
				if (statusesOf(statuses, false).join(",") !== known) {
					page = await readPage();
					active = await readWhole(env, folder, page.value.issues, context);
				}
			}
		}
		let issues = [...active, ...done];
		const epics = issues.some((issue) => issue.type === "epic" && !isDone(issue))
			? await run(["epic", "status"], parseEpics)
			: undefined;
		// The done parents not closed lately. The first look leaves them to what follows it where it counted epics, so it
		// takes no more commands than it may.
		const known = new Map(hadDone.map((issue) => [issue.id, issue]));
		if (had !== undefined || epics === undefined)
			issues.push(...(await doneParents(env, folder, issues, known, statuses, context)));
		const before_ = new Map(had?.issues.map((issue) => [issue.id, issue]));
		issues = issues.map((issue) => {
			const childCount = epics?.get(issue.id)?.children ?? before_.get(issue.id)?.childCount ?? 0;
			return { ...issue, childCount };
		});
		return {
			issues: settled(issues, new Set(), true).sort(byId_),
			total: active.length,
			complete: true,
			recentCut,
			attentionCut: false,
			counted: had?.counted,
			statuses,
		};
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
	const off = [...new Set([...page.value.deferred, ...attention.value.deferred])];
	const blocked = await blockedAmong(
		env,
		folder,
		rows.map((issue) => issue.id),
		context,
	);
	return {
		issues: settled(standing(rows, blocked, new Set(off), new Set()), new Set(off), false),
		total: statusesOf(statuses, false).reduce((sum, status) => sum + (counts.get(status) ?? 0), 0),
		complete: false,
		large: true,
		recentCut: false,
		attentionCut: attention.value.issues.length === attention.limit,
		off,
		statuses,
	};
}

/**
 * A later look at a large store: the first page, and whatever was changed since the latest change held, done issues too,
 * with their flags. What a change leaves no time on (a comment, a label, a relation, a deletion) comes with what follows.
 */
async function changedSince(
	env: ExecutionEnv,
	folder: string,
	had: Listed & { readonly statuses: ReadonlyMap<string, Category> },
	page: { readonly issues: Issue[]; readonly deferred: ReadonlySet<string> },
	context: Context,
): Promise<Listed & { readonly statuses: ReadonlyMap<string, Category> }> {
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
	const off = new Set(had.off);
	for (const row of rows) off.delete(row.id);
	for (const id of [...page.deferred, ...changed.value.deferred]) off.add(id);
	const blocked = await blockedAmong(
		env,
		folder,
		rows.filter((issue) => !isDone(issue)).map((issue) => issue.id),
		context,
	);
	const issues = settled(upserted(had.issues, standing(rows, blocked, off, new Set())), off, had.complete);
	return {
		...had,
		issues,
		total: had.complete ? issues.filter((issue) => !isDone(issue)).length : had.total,
		off: [...off],
	};
}
