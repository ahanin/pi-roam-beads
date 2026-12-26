// What is read on demand, a page at a time: the rest of a large active set, history, a search, and what one issue relates
// to. bd takes no offset for a local database and orders by no id, so a page begins at the instant the last one ended,
// without the issues of that instant already held.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { ask, askPage, bd, failed, ID, noIssue, parsed, READING, wordsOf } from "./bd.ts";
import { type Category, type Issue, PAGE, RELATED_MAX } from "./contract.ts";
import { queryOf } from "./filter.ts";
import { parseCounts, parseRelated } from "./parse.ts";
import { bare, blockedAmong, DONE_ALONE, issuesById, ROWS, standing, statusesOf } from "./rows.ts";

/** One page: its issues, and where the next begins, none at the end; `total`: how many there are, on the first page. */
export type Page = { issues: Issue[]; next?: string; total?: number };

/**
 * Where a page ends, as the next one's beginning: in which part, the instant of the last issue, and the issues of that
 * instant already held; `past`: all of that instant are.
 */
type After = { readonly part: number; readonly at: string; readonly ids: readonly string[]; readonly past?: boolean };

/** The most issues of one instant a page's beginning can leave out: the command line that names them has an end. */
const TIES_MAX = 5_000;

function afterOf(cursor: string | undefined): After {
	if (cursor === undefined) return { part: 0, at: "", ids: [] };
	const value = parsed(() => JSON.parse(cursor) as Partial<After>);
	return {
		part: typeof value.part === "number" ? value.part : 0,
		at: typeof value.at === "string" && !Number.isNaN(Date.parse(value.at)) ? value.at : "",
		ids: Array.isArray(value.ids) ? value.ids.filter((id) => typeof id === "string" && ID.test(id)) : [],
		past: value.past === true,
	};
}

/** bd writes times to the second, and what it is asked for as before or after an instant leaves the instant out. */
const shifted = (at: string, by: number) => new Date(Date.parse(at) + by).toISOString().replace(/\.\d+Z$/, "Z");

/** Where the page after `issues`, the first newest first by `timeOf`, begins. */
export function cursorAfter(issues: readonly Issue[], timeOf: (issue: Issue) => string): string {
	const at = issues.reduce((least, issue) => (least === "" || timeOf(issue) < least ? timeOf(issue) : least), "");
	const ids = issues.filter((issue) => timeOf(issue) === at).map((issue) => issue.id);
	return JSON.stringify({ part: 0, at, ids });
}

/** What a page is asked with: at most `limit`, made before `before`, or of the instant `tie` without those held. */
type Asked = { readonly limit: number; readonly before?: string; readonly tie?: After };

type Answered = { readonly issues: readonly Issue[]; readonly limit: number };

/**
 * The page after `after`, newest first by `timeOf`. `excludes`: `ask` leaves the held ones out itself. Else they are
 * among what it answers, unless a whole page is of one instant: then that instant is asked for without them (`tie`).
 */
async function pageAfter(
	after: After,
	timeOf: (issue: Issue) => string,
	ask: (asked: Asked) => Promise<Answered>,
	excludes: boolean,
): Promise<{ readonly issues: Issue[]; readonly next: After | undefined }> {
	const { at, part } = after;
	const tie = !excludes && !after.past && after.ids.length >= PAGE;
	const asked: Asked = tie
		? { limit: PAGE, tie: after }
		: at === ""
			? { limit: PAGE }
			: after.past
				? { limit: PAGE, before: at }
				: { limit: excludes ? PAGE : PAGE + after.ids.length, before: shifted(at, 1_000) };
	const rows = await ask(asked);
	const held = new Set(after.past ? [] : after.ids);
	const issues = rows.issues.filter((issue) => !held.has(issue.id)).slice(0, PAGE);
	const more = rows.issues.length >= rows.limit;
	if (tie) {
		const ids = [...after.ids, ...issues.map((issue) => issue.id)];
		const next = more && ids.length < TIES_MAX ? { part, at, ids } : { part, at, ids: [], past: true };
		return { issues, next };
	}
	const last = issues.reduce((least, issue) => (least === "" || timeOf(issue) < least ? timeOf(issue) : least), "");
	if (!more || last === "") return { issues, next: undefined };
	const same = issues.filter((issue) => timeOf(issue) === last).map((issue) => issue.id);
	return { issues, next: { part, at: last, ids: last === at && !after.past ? [...after.ids, ...same] : same } };
}

/** The query that holds the instant `at` of `field`, without the ids held. */
const tieOf = (field: "created" | "closed", { at, ids }: After) => [
	`${field}>"${shifted(at, -1_000)}"`,
	`${field}<"${shifted(at, 1_000)}"`,
	`NOT (${ids.map((id) => `id="${id}"`).join(" OR ")})`,
];

const some = (statuses: readonly string[]) => `(${statuses.map((status) => `status=${status}`).join(" OR ")})`;

/**
 * A page of the issues that aren't done, the last made first, as bd says each stands, with the parents these name; the
 * first of them is what a look reads, so this is asked from its `next`.
 */
export async function activePage(
	env: ExecutionEnv,
	folder: string,
	cursor: string | undefined,
	categories: ReadonlyMap<string, Category>,
	context: Context,
): Promise<Page> {
	const open = statusesOf(categories, false);
	const deferred = new Set<string>();
	const parse = (json: string) => {
		const read = bare(json, categories);
		for (const id of read.deferred) deferred.add(id);
		return read.issues;
	};
	const { issues, next } = await pageAfter(
		afterOf(cursor),
		(issue) => issue.created,
		async ({ limit, before, tie }) => {
			const args =
				tie === undefined
					? [
							...["list", "--status", open.join(","), "--sort", "created", ...ROWS],
							...(before === undefined ? [] : ["--created-before", before]),
						]
					: ["query", [some(open), ...tieOf("created", tie)].join(" AND "), "--all", "--sort", "id"];
			const read = await askPage(env, folder, args, limit, parse, context);
			return { issues: read.value, limit: read.limit };
		},
		false,
	);
	const held = new Set(issues.map((issue) => issue.id));
	const missing = [
		...new Set(issues.flatMap((issue) => (issue.parent === null || held.has(issue.parent) ? [] : issue.parent))),
	].slice(0, PAGE);
	const parents = await issuesById(env, folder, missing, categories, context);
	for (const id of parents.deferred) deferred.add(id);
	const rows = [...issues, ...parents.issues];
	const blocked = await blockedAmong(
		env,
		folder,
		rows.filter((issue) => issue.category !== "done").map((issue) => issue.id),
		context,
	);
	const shut = new Set(rows.filter((issue) => issue.status === "closed").map((issue) => issue.id));
	return {
		issues: standing(rows, blocked, deferred, shut),
		...(next === undefined ? {} : { next: JSON.stringify(next) }),
	};
}

/** What narrows history: one value of each field (`""`: any), and the parent. */
export type Narrow = {
	readonly type: string;
	readonly priority: string;
	readonly label: string;
	readonly assignee: string;
	readonly parent?: string;
};

const FIELDS = ["type", "priority", "label", "assignee", "parent"] as const;

const flagsOf = (narrow: Narrow): string[] =>
	FIELDS.flatMap((field) => {
		const value = narrow[field] ?? "";
		return value === "" ? [] : [`--${field}=${value}`];
	});

const quoted = (value: string) => `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

/**
 * A page of the done issues, the last closed first, and after them those of the project's own done statuses, which bd
 * gives no closing time, the last made first.
 */
export async function closedIssues(
	env: ExecutionEnv,
	folder: string,
	narrow: Narrow,
	cursor: string | undefined,
	categories: ReadonlyMap<string, Category> = DONE_ALONE,
	context: Context,
): Promise<Page> {
	const flags = flagsOf(narrow);
	const own = statusesOf(categories, true).filter((name) => name !== "closed");
	const after = afterOf(cursor);
	const part =
		after.part === 0
			? { statuses: ["closed"], sort: "closed" as const, time: (issue: Issue) => issue.closed }
			: { statuses: own, sort: "created" as const, time: (issue: Issue) => issue.created };
	const parse = (json: string) => bare(json, categories).issues;
	const { issues, next } = await pageAfter(
		after,
		part.time,
		async ({ limit, before, tie }) => {
			// bd's queries know no parent, so under one the held ones are asked for again.
			const args =
				tie === undefined || narrow.parent !== undefined
					? [
							...["list", "--status", part.statuses.join(","), "--sort", part.sort, ...flags, ...ROWS],
							...(before === undefined ? [] : [`--${part.sort}-before`, before]),
							...(tie === undefined ? [] : [`--${part.sort}-before`, shifted(tie.at, 1_000)]),
						]
					: [
							"query",
							[
								some(part.statuses),
								...tieOf(part.sort, tie),
								...(["type", "priority", "label", "assignee"] as const).flatMap((field) =>
									narrow[field] === "" ? [] : [`${field}=${quoted(narrow[field])}`],
								),
							].join(" AND "),
							"--all",
							"--sort",
							"id",
						];
			const asked = tie !== undefined && narrow.parent !== undefined ? limit + tie.ids.length : limit;
			const read = await askPage(env, folder, args, asked, parse, context);
			return { issues: read.value, limit: read.limit };
		},
		false,
	);
	const following = next ?? (after.part === 0 && own.length > 0 ? { part: 1, at: "", ids: [] } : undefined);
	let total: number | undefined;
	if (cursor === undefined) {
		const counts = await ask(env, folder, ["count", "--by-status", ...flags], parseCounts, context);
		total = [...counts].reduce((sum, [status, count]) => (categories.get(status) === "done" ? sum + count : sum), 0);
	}
	return {
		issues,
		...(following === undefined ? {} : { next: JSON.stringify(following) }),
		...(total === undefined ? {} : { total }),
	};
}

/**
 * A page of the issues, done ones too, that hold every one of `words` in their title, description or notes, or whose id
 * begins with it; the last made first. `open`: the closed ones left out. What is blocked or ready isn't said.
 */
export async function findIssues(
	env: ExecutionEnv,
	folder: string,
	words: readonly string[],
	context: Context,
	cursor?: string,
	categories: ReadonlyMap<string, Category> = DONE_ALONE,
	open = false,
): Promise<Page> {
	if (words.length === 0) return { issues: [] };
	const after = afterOf(cursor);
	const { issues, next } = await pageAfter(
		after,
		(issue) => issue.created,
		async ({ limit, before }) => {
			const query = [
				queryOf(words),
				...(open ? ["status!=closed"] : []),
				...(before === undefined ? [] : [`created<"${before}"`]),
				...(before === undefined || after.past || after.ids.length === 0
					? []
					: [`NOT (${after.ids.map((id) => `id="${id}"`).join(" OR ")})`]),
			].join(" AND ");
			const args = ["query", query, "--all", "--sort", "created"];
			const read = await askPage(env, folder, args, limit, (json) => bare(json, categories).issues, context);
			return { issues: read.value, limit: read.limit };
		},
		true,
	);
	return { issues, ...(next === undefined ? {} : { next: JSON.stringify(next) }) };
}

/** How far up the parents of what relates to an issue are read. */
const PARENT_STEPS = 8;

/**
 * Issue `id` with what it relates to, what relates to it and the parents of these, as bd says each stands; `partial`: too
 * many relate to it to read them. Its done children are a page of history.
 */
export async function relatedOf(
	env: ExecutionEnv,
	folder: string,
	id: string,
	categories: ReadonlyMap<string, Category> = DONE_ALONE,
	context: Context,
): Promise<{ readonly issues: Issue[]; readonly partial: boolean }> {
	if (!ID.test(id)) throw noIssue(id);
	const out = await bd(env, folder, [...READING, "show", id, "--json"], context);
	// Deleted: none, so a pane drops it.
	if (out.exitCode !== 0) {
		if (/no issues? found|not found/i.test(out.stderr + out.stdout)) return { issues: [], partial: false };
		throw failed(wordsOf(out));
	}
	let row = parsed(() => parseRelated(out.stdout));
	if (row === undefined) return { issues: [], partial: false };
	const partial = row.dependents > RELATED_MAX;
	if (!partial && row.dependents > 0)
		row = (await ask(env, folder, ["show", id, "--include-dependents"], parseRelated, context)) ?? row;
	const wanted = [...new Set([id, ...row.ids])];
	const first = await issuesById(env, folder, wanted.slice(0, RELATED_MAX), categories, context);
	const issues = [...first.issues];
	const deferred = new Set(first.deferred);
	const held = new Set(issues.map((issue) => issue.id));
	let children: readonly Issue[] = issues;
	for (let step = 0; step < PARENT_STEPS; step++) {
		const missing = [
			...new Set(children.flatMap((issue) => (issue.parent === null || held.has(issue.parent) ? [] : issue.parent))),
		].slice(0, RELATED_MAX + 20 - issues.length);
		if (missing.length === 0) break;
		const above = await issuesById(env, folder, missing, categories, context);
		children = above.issues;
		for (const each of above.deferred) deferred.add(each);
		for (const issue of children) held.add(issue.id);
		issues.push(...children);
	}
	const blocked = await blockedAmong(
		env,
		folder,
		issues.filter((issue) => issue.category !== "done").map((issue) => issue.id),
		context,
	);
	const shut = new Set(issues.filter((issue) => issue.status === "closed").map((issue) => issue.id));
	return { issues: standing(issues, blocked, deferred, shut), partial: partial || wanted.length > RELATED_MAX };
}
