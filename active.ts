// The one place that loads the active set, so another way of reading it replaces this alone. A store whose issues that
// aren't done fit one page is read whole, with bd's own lists of what is blocked and ready. A larger one is read as its
// newest page, what is under way or waits for a person, and what these name outside; the rest is read on demand
// (`pages.ts`), and what counts all of them comes from bd's counts.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { ask, askPage } from "./bd.ts";
import type { Category, Issue } from "./contract.ts";
import { RECENT_MS } from "./now.ts";
import { cursorAfter } from "./pages.ts";
import { parseBlocked, parseCounts, parseEpics, parseReady, parseStatuses } from "./parse.ts";
import { bare, blockedAmong, issuesById, ROWS, standing, statusesOf } from "./rows.ts";

/**
 * The rows of one look are these: the page and its flags, what is under way, what they name, each with its flag, and what
 * was closed lately; together no more than 500.
 */
export const ACTIVE_PAGE = 125;
export const ATTENTION_MAX = 50;
export const CONTEXT_MAX = 50;
export const RECENT_MAX = 50;
/** A store read whole lists more of what was closed lately. */
const RECENT_WHOLE_MAX = 200;

/** How far up done parents are read in a store read whole. */
const PARENT_STEPS = 8;

/** What a read of the issues left: the issues, by id, and what the next one needs of it. */
export type Listed = {
	/** What of the active set was read, what was closed lately, and what these name. */
	readonly issues: readonly Issue[];
	/** How many issues aren't done, read or not. */
	readonly total: number;
	/** Where the next page of the active set begins; none where all of it is read. */
	readonly next?: string;
	/** More was closed lately than is listed. */
	readonly recentCut: boolean;
	/** More is under way or waits for a person than was read. */
	readonly attentionCut: boolean;
	/** How many are closed, where they were counted. */
	readonly closed?: number;
	/** What bd counts each status as. */
	readonly statuses?: ReadonlyMap<string, Category>;
};

const byId = (a: Issue, b: Issue) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const isDone = (issue: Issue) => issue.category === "done";

/** What a comparison of two reads of an issue leaves out, as counted apart. */
const uncounted = (issue: Issue) => ({ ...issue, childCount: 0, childDone: 0 });

/**
 * The issues the pane works with, gates included, without their long texts, and how bd says each stands. `had`: what the
 * read before left; what a change can't have touched is taken from it. One command after another: bd lets one process at
 * a time into the database, and the agents' own calls wait too.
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
	const names = () => statusesOf(statuses, false).join(",");
	const readPage = () =>
		askPage(
			env,
			folder,
			["list", "--status", names(), "--sort", "created", ...ROWS],
			ACTIVE_PAGE,
			(json) => ({ json, ...bare(json, statuses) }),
			context,
		);
	const recentlyClosed = async (most: number) => {
		const since = new Date(Date.now() - RECENT_MS).toISOString();
		const args = ["list", "--status", "closed", "--closed-after", since, "--sort", "closed", "--limit", String(most)];
		return (await run([...args, ...ROWS], (json) => bare(json, statuses))).issues;
	};
	const hadDone = had?.issues.filter(isDone) ?? [];
	let page = await readPage();

	if (page.value.issues.length < page.limit) {
		// Read whole, with bd's own answers.
		const blockers = await run(["blocked"], parseBlocked);
		const ready = await run(["ready", "--limit", "0", "--brief"], parseReady);
		const stand = (issues: readonly Issue[]) =>
			issues.map((issue) => ({
				...issue,
				blockers: [...(blockers.get(issue.id) ?? [])],
				ready: ready.has(issue.id),
			}));
		let active = stand(page.value.issues);
		const before = had?.issues.filter((issue) => !isDone(issue)) ?? [];
		const listed = new Set(active.map((issue) => issue.id));
		const gone = had?.next === undefined ? before.filter((issue) => !listed.has(issue.id)) : [];
		// A change that shows in none of the active rows was one to what is done, or to the project's statuses.
		const elsewhere =
			gone.length === 0 && JSON.stringify([...active].sort(byId)) === JSON.stringify(before.map(uncounted));
		const again = had === undefined || had.next !== undefined || gone.length > 0 || elsewhere;
		let { recentCut } = had ?? { recentCut: false };
		let done = hadDone.filter((issue) => !listed.has(issue.id));
		if (again) {
			const recent = await recentlyClosed(RECENT_WHOLE_MAX);
			recentCut = recent.length === RECENT_WHOLE_MAX;
			done = recent.filter((issue) => !listed.has(issue.id));
			// What left and wasn't closed was deleted, or has a status not known yet.
			const closed = new Set(done.map((issue) => issue.id));
			if (had !== undefined && (elsewhere || gone.some((issue) => !closed.has(issue.id)))) {
				const known = names();
				statuses = await readStatuses();
				if (names() !== known) {
					page = await readPage();
					active = stand(page.value.issues);
				}
			}
		}
		const issues = [...active, ...done];
		if (issues.some((issue) => issue.type === "epic" && !isDone(issue))) {
			const epics = await run(["epic", "status"], parseEpics);
			for (const [at, issue] of issues.entries()) {
				const childCount = epics.get(issue.id)?.children ?? 0;
				const open = active.filter((each) => each.parent === issue.id).length;
				// All that isn't done is here, so the other children are done.
				issues[at] = { ...issue, childCount, childDone: Math.max(0, childCount - open) };
			}
		}
		// The parents that are done and not lately: by their ids, each step up.
		const known = new Map(again ? [] : hadDone.map((issue) => [issue.id, issue]));
		const held = new Set(issues.map((issue) => issue.id));
		let children: readonly Issue[] = issues;
		for (let step = 0; step < PARENT_STEPS; step++) {
			const missing = [
				...new Set(
					children.flatMap((issue) => (issue.parent === null || held.has(issue.parent) ? [] : issue.parent)),
				),
			];
			if (missing.length === 0) break;
			const found = missing.flatMap((id) => known.get(id) ?? []);
			const unknown = missing.filter((id) => !known.has(id));
			found.push(...(await issuesById(env, folder, unknown, statuses, context)).issues);
			for (const issue of found) held.add(issue.id);
			issues.push(...found);
			children = found;
		}
		return { issues: issues.sort(byId), total: active.length, recentCut, attentionCut: false, statuses };
	}

	let counts = await run(["count", "--by-status"], parseCounts);
	// A status the project got since it was last asked.
	if ([...counts.keys()].some((status) => !statuses.has(status))) {
		statuses = await readStatuses();
		page = await readPage();
		counts = await run(["count", "--by-status"], parseCounts);
	}
	const total = statusesOf(statuses, false).reduce((sum, status) => sum + (counts.get(status) ?? 0), 0);
	const closed = counts.get("closed") ?? 0;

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
	const active = new Map(page.value.issues.map((issue) => [issue.id, issue]));
	for (const issue of attention.value.issues) active.set(issue.id, issue);
	const deferred = new Set([...page.value.deferred, ...attention.value.deferred]);

	let { recentCut } = had ?? { recentCut: false };
	let done = hadDone.filter((issue) => !active.has(issue.id));
	if (closed === 0) {
		done = [];
		recentCut = false;
	} else if (had?.closed !== closed) {
		const recent = await recentlyClosed(RECENT_MAX);
		recentCut = recent.length === RECENT_MAX;
		done = recent.filter((issue) => !active.has(issue.id));
	}

	let rows = [...active.values(), ...done];
	const held = new Set(rows.map((issue) => issue.id));
	const under = attention.value.issues;
	const parents = (issues: readonly Issue[]) => issues.flatMap((issue) => issue.parent ?? []);
	const blocking = (issues: readonly Issue[]) =>
		issues.flatMap((issue) => issue.links.flatMap((link) => (link.type === "blocks" ? link.to : [])));
	// Asked where there are epics to count: one among the rows, or a parent outside them, mostly an epic. bd's epics
	// name no parents and relations, so those not here are read like the other missing ones.
	const epics =
		rows.some((issue) => issue.type === "epic" && !isDone(issue)) ||
		parents([...under, ...page.value.issues]).some((id) => !held.has(id))
			? await run(["epic", "status"], parseEpics)
			: undefined;
	const named = [
		...parents(under),
		...blocking(under),
		...parents(page.value.issues),
		...(epics?.keys() ?? []),
		...blocking(page.value.issues),
	];
	const missing = [...new Set(named.filter((id) => !held.has(id)))].slice(0, CONTEXT_MAX);
	const context_ = await issuesById(env, folder, missing, statuses, context);
	for (const id of context_.deferred) deferred.add(id);
	rows = [...rows, ...context_.issues];
	const blocked = await blockedAmong(
		env,
		folder,
		rows.filter((issue) => !isDone(issue)).map((issue) => issue.id),
		context,
	);
	const shut = new Set(rows.filter((issue) => issue.status === "closed").map((issue) => issue.id));
	const issues = standing(rows, blocked, deferred, shut).map((issue) => {
		const epic = epics?.get(issue.id);
		return epic === undefined ? issue : { ...issue, childCount: epic.children, childDone: epic.closed };
	});
	const next = cursorAfter(page.value.issues, (issue) => issue.created);
	return {
		issues: issues.sort(byId),
		total,
		next,
		recentCut,
		attentionCut: attention.value.issues.length === attention.limit,
		closed,
		statuses,
	};
}
