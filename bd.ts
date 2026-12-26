// `bd` on a machine, as the pane runs it, and its reads: read only and without its remote sync.
import { type Context, invalid } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { type Category, type Issue, type IssueTexts, PAGE, RELATED_MAX } from "./contract.ts";
import { queryOf } from "./filter.ts";
import { messages } from "./messages.ts";
import { RECENT_MS } from "./now.ts";
import {
	parseBlocked,
	parseCounts,
	parseEpics,
	parseField,
	parseList,
	parseReady,
	parseRelated,
	parseShow,
	parseStatuses,
} from "./parse.ts";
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
	if (ran.kind === "missing")
		throw invalid("args", "beads: bd is not installed", { message: messages.message("notInstalled") });
	throw failed(ran.why);
}

/** Whether bd is there to run. */
export async function installed(env: ExecutionEnv, cwd: string, context: Context): Promise<boolean> {
	return (await run(env, cwd, ["bd", "version"], READ_MS, context)).kind !== "missing";
}

const read = (env: ExecutionEnv, cwd: string, args: readonly string[], context: Context) =>
	bd(env, cwd, [...READING, ...args], context);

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

/** How many of the lately closed issues are read at most. */
export const RECENT_MAX = 200;

/** The issues one command is asked for by id. */
const IDS_BATCH = 200;

/** How far up closed parents are read. */
const PARENT_STEPS = 8;

/** What a read of the issues left: the issues, by id, and what the next one needs of it. */
export type Listed = {
	/** What isn't done, what was closed lately, and the done parents of these. */
	readonly issues: readonly Issue[];
	/** More was closed lately than is listed. */
	readonly recentCut: boolean;
	/** What bd counts each status as. */
	readonly statuses?: ReadonlyMap<string, Category>;
};

/** Without its statuses, bd's own done one. */
const DONE_ALONE: ReadonlyMap<string, Category> = new Map([["closed", "done"]]);

const ask = async <T>(
	env: ExecutionEnv,
	folder: string,
	args: readonly string[],
	parse: (json: string) => T,
	context: Context,
): Promise<T> => {
	const out = await read(env, folder, [...args, "--json"], context);
	if (out.exitCode !== 0) throw failed(wordsOf(out));
	return parsed(() => parse(out.stdout));
};

const ROWS = ["--flat", "--brief", "--include-gates"] as const;

const statusesOf = (statuses: ReadonlyMap<string, Category>, done: boolean) =>
	[...statuses].filter(([, category]) => (category === "done") === done).map(([name]) => name);

const byId = (a: Issue, b: Issue) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The one place that loads the active set, the issues that aren't done, so another way of reading it (bounded or in
 * parts) replaces this alone: what blocks each, which are ready, and the issues themselves. Each of the three grows with
 * the active work.
 */
async function readActive(
	env: ExecutionEnv,
	folder: string,
	statuses: ReadonlyMap<string, Category>,
	context: Context,
) {
	const run = <T>(args: readonly string[], parse: (json: string) => T) => ask(env, folder, args, parse, context);
	const blockers = await run(["blocked"], parseBlocked);
	const ready = await run(["ready", "--limit", "0", "--brief"], parseReady);
	/** The open ones again, for statuses read anew. */
	const list = (categories: ReadonlyMap<string, Category>) =>
		run(
			["list", "--status", statusesOf(categories, false).join(","), "--limit", "0", ...ROWS],
			(json) => parseList(json, { categories, blockers, ready }).issues,
		);
	return { blockers, ready, issues: await list(statuses), list };
}

/**
 * The issues the pane works with, gates included, without their long texts, and how bd says each stands: the ones that
 * aren't done, those closed in the last day, and the done parents of these. History is not listed (see `closedIssues`).
 * `had`: what the read before left; what a change can't have touched is taken from it. One command after another: bd lets
 * one process at a time into the database, and the agents' own calls wait too.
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
	const open = await readActive(env, folder, statuses, context);
	const rows = (args: readonly string[]) =>
		run(
			["list", ...args, ...ROWS],
			(json) => parseList(json, { categories: statuses, blockers: open.blockers, ready: open.ready }).issues,
		);
	let active = open.issues;

	const before = had?.issues.filter((issue) => issue.category !== "done") ?? [];
	const listed = new Set(active.map((issue) => issue.id));
	const gone = before.filter((issue) => !listed.has(issue.id));
	// A change that shows in none of the active rows was one to what is done, or to the project's statuses.
	const elsewhere =
		gone.length === 0 &&
		JSON.stringify([...active].sort(byId)) === JSON.stringify(before.map((issue) => ({ ...issue, childCount: 0 })));
	const again = had === undefined || gone.length > 0 || elsewhere;

	let { recentCut } = had ?? { recentCut: false };
	let done = had?.issues.filter((issue) => issue.category === "done" && !listed.has(issue.id)) ?? [];
	if (again) {
		const since = new Date(Date.now() - RECENT_MS).toISOString();
		const recent = await rows([
			"--status",
			"closed",
			"--closed-after",
			since,
			"--sort",
			"closed",
			"--limit",
			String(RECENT_MAX),
		]);
		recentCut = recent.length === RECENT_MAX;
		done = recent.filter((issue) => !listed.has(issue.id));
		// What left and wasn't closed was deleted, or has a status not known yet.
		const closedNow = new Set(done.map((issue) => issue.id));
		if (had !== undefined && (elsewhere || gone.some((issue) => !closedNow.has(issue.id)))) {
			const names = statusesOf(statuses, false).join(",");
			statuses = await readStatuses();
			if (statusesOf(statuses, false).join(",") !== names) active = await open.list(statuses);
		}
	}

	const issues = [...active, ...done];
	if (issues.some((issue) => issue.type === "epic" && issue.category !== "done")) {
		const children = await run(["epic", "status"], parseEpics);
		for (const [at, issue] of issues.entries()) issues[at] = { ...issue, childCount: children.get(issue.id) ?? 0 };
	}

	// The parents that are done and not lately: by their ids, each step up.
	const known = new Map(
		again ? [] : had.issues.filter((issue) => issue.category === "done").map((issue) => [issue.id, issue]),
	);
	const held = new Set(issues.map((issue) => issue.id));
	let children: readonly Issue[] = issues;
	for (let step = 0; step < PARENT_STEPS; step++) {
		const missing = [
			...new Set(children.flatMap((issue) => (issue.parent === null || held.has(issue.parent) ? [] : issue.parent))),
		];
		if (missing.length === 0) break;
		const found = missing.flatMap((id) => known.get(id) ?? []);
		const unknown = missing.filter((id) => !known.has(id));
		found.push(...(await issuesById(env, folder, unknown, statuses, context)));
		for (const issue of found) held.add(issue.id);
		issues.push(...found);
		children = found;
	}
	return { issues: issues.sort(byId), recentCut, statuses };
}

/** An id is never read as an option or as two. */
const ID = /^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u;

/** The issues of `ids` there are, done ones too; what blocks them isn't said, as this asks for done ones. */
export async function issuesById(
	env: ExecutionEnv,
	folder: string,
	ids: readonly string[],
	categories: ReadonlyMap<string, Category> = DONE_ALONE,
	context: Context,
): Promise<Issue[]> {
	const wanted = ids.filter((id) => ID.test(id));
	const found: Issue[] = [];
	for (let at = 0; at < wanted.length; at += IDS_BATCH) {
		const batch = wanted.slice(at, at + IDS_BATCH).join(",");
		found.push(
			...(await ask(
				env,
				folder,
				["list", "--all", "--id", batch, "--limit", "0", ...ROWS],
				(json) => parseList(json, { categories, blockers: new Map(), ready: new Set() }).issues,
				context,
			)),
		);
	}
	return found;
}

/** One page: its issues, and where the next begins, none at the end; `total`: how many there are, on the first page. */
export type Page = { issues: Issue[]; next?: string; total?: number };

/**
 * Where a page ends, as the next one's beginning: in which part, the instant of the last issue, and the issues of that
 * instant already held, as bd orders by no id and takes no offset.
 */
type After = { readonly part: number; readonly at: string; readonly ids: readonly string[] };

function afterOf(cursor: string | undefined): After {
	if (cursor === undefined) return { part: 0, at: "", ids: [] };
	const value = parsed(() => JSON.parse(cursor) as Partial<After>);
	return {
		part: typeof value.part === "number" ? value.part : 0,
		at: typeof value.at === "string" && !Number.isNaN(Date.parse(value.at)) ? value.at : "",
		ids: Array.isArray(value.ids) ? value.ids.filter((id) => typeof id === "string") : [],
	};
}

/** The second after `at`, as bd writes times: what bd asks as "before" leaves out the instant itself. */
const past = (at: string) => new Date(Date.parse(at) + 1_000).toISOString().replace(/\.\d+Z$/, "Z");

/**
 * The page after `after` of what `ask` gives newest first by `timeOf`: `ask` is given how many to answer, and the instant
 * to begin before (`""`: from the newest). `next` is none where there is no more of this part.
 */
async function pageAfter(
	after: After,
	timeOf: (issue: Issue) => string,
	ask: (limit: number, before: string) => Promise<Issue[]>,
): Promise<{ readonly issues: Issue[]; readonly next: After | undefined }> {
	const limit = PAGE + after.ids.length;
	const rows = await ask(limit, after.at === "" ? "" : past(after.at));
	const held = new Set(after.ids);
	const issues = rows.filter((issue) => !held.has(issue.id)).slice(0, PAGE);
	const last = issues.at(-1);
	if (rows.length < limit || last === undefined) return { issues, next: undefined };
	const at = timeOf(last);
	const same = issues.filter((issue) => timeOf(issue) === at).map((issue) => issue.id);
	return { issues, next: { part: after.part, at, ids: at === after.at ? [...after.ids, ...same] : same } };
}

/** What narrows history: one value of each field (`""`: any), and the parent. */
export type Narrow = {
	readonly type: string;
	readonly priority: string;
	readonly label: string;
	readonly assignee: string;
	readonly parent?: string;
};

const flagsOf = (narrow: Narrow): string[] =>
	(["type", "priority", "label", "assignee", "parent"] as const).flatMap((field) => {
		const value = narrow[field] ?? "";
		return value === "" ? [] : [`--${field}=${value}`];
	});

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
	const run = <T>(args: readonly string[], parse: (json: string) => T) => ask(env, folder, args, parse, context);
	const flags = flagsOf(narrow);
	const own = statusesOf(categories, true).filter((name) => name !== "closed");
	const after = afterOf(cursor);
	const part =
		after.part === 0
			? { status: "closed", sort: "closed", before: "--closed-before", time: (issue: Issue) => issue.closed }
			: {
					status: own.join(","),
					sort: "created",
					before: "--created-before",
					time: (issue: Issue) => issue.created,
				};
	const { issues, next } = await pageAfter(after, part.time, (limit, before) =>
		run(
			[
				"list",
				...["--status", part.status, "--sort", part.sort, "--limit", String(limit)],
				...(before === "" ? [] : [part.before, before]),
				...flags,
				...ROWS,
			],
			(json) => parseList(json, { categories, blockers: new Map(), ready: new Set() }).issues,
		),
	);
	const following = next ?? (after.part === 0 && own.length > 0 ? { part: 1, at: "", ids: [] } : undefined);
	let total: number | undefined;
	if (cursor === undefined) {
		const counts = await run(["count", "--by-status", ...flags], parseCounts);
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
 * begins with it; the last made first.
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
	const { issues, next } = await pageAfter(
		afterOf(cursor),
		(issue) => issue.created,
		(limit, before) => {
			const query = [
				queryOf(words),
				...(open ? ["status!=closed"] : []),
				...(before === "" ? [] : [`created<"${before}"`]),
			].join(" AND ");
			return ask(
				env,
				folder,
				["query", query, "--all", "--sort", "created", "--limit", String(limit)],
				(json) => parseList(json, { categories, blockers: new Map(), ready: new Set() }).issues,
				context,
			);
		},
	);
	return { issues, ...(next === undefined ? {} : { next: JSON.stringify(next) }) };
}

/**
 * Issue `id` with what it relates to, what relates to it and the parents of these; `partial`: too many relate to it to
 * read them. Its done children are a page of history.
 */
export async function relatedOf(
	env: ExecutionEnv,
	folder: string,
	id: string,
	categories: ReadonlyMap<string, Category> = DONE_ALONE,
	context: Context,
): Promise<{ readonly issues: Issue[]; readonly partial: boolean }> {
	if (!ID.test(id)) throw noIssue(id);
	const show = (...more: string[]) => ask(env, folder, ["show", id, ...more], parseRelated, context);
	const out = await read(env, folder, ["show", id, "--json"], context);
	// Deleted: none, so a pane drops it.
	if (out.exitCode !== 0) {
		if (/no issues? found|not found/i.test(out.stderr + out.stdout)) return { issues: [], partial: false };
		throw failed(wordsOf(out));
	}
	let row = parsed(() => parseRelated(out.stdout));
	if (row === undefined) return { issues: [], partial: false };
	const partial = row.dependents > RELATED_MAX;
	if (!partial && row.dependents > 0) row = (await show("--include-dependents")) ?? row;
	const wanted = [...new Set([id, ...row.ids])];
	const issues = await issuesById(env, folder, wanted.slice(0, RELATED_MAX), categories, context);
	const held = new Set(issues.map((issue) => issue.id));
	let children: readonly Issue[] = issues;
	for (let step = 0; step < PARENT_STEPS; step++) {
		const missing = [
			...new Set(children.flatMap((issue) => (issue.parent === null || held.has(issue.parent) ? [] : issue.parent))),
		].slice(0, RELATED_MAX + 20 - issues.length);
		if (missing.length === 0) break;
		children = await issuesById(env, folder, missing, categories, context);
		for (const issue of children) held.add(issue.id);
		issues.push(...children);
	}
	return { issues, partial: partial || wanted.length > RELATED_MAX };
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

function noIssue(id: string) {
	return invalid("args", `beads: no issue ${id}`, { message: messages.message("noIssue", id) });
}
