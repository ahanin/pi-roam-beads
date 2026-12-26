// bd's JSON as the contract's issues. bd answers a bare array or `{ issues: [...] }` depending on its version and
// flags; both are read, and fields it leaves out take their empty values.
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import {
	type Category,
	COMMENTS_MAX,
	type EditField,
	type Field,
	type Gate,
	type Issue,
	type IssueTexts,
	TEXT_MAX,
} from "./contract.ts";

/** What is read of an issue as bd writes it, unchecked. */
type Row = {
	readonly [Field in
		| "issues"
		| "id"
		| "title"
		| "status"
		| "priority"
		| "issue_type"
		| "assignee"
		| "parent"
		| "dependencies"
		| "type"
		| "depends_on_id"
		| "updated_at"
		| "started_at"
		| "closed_at"
		| "labels"
		| "description"
		| "design"
		| "acceptance_criteria"
		| "notes"
		| "close_reason"
		| "blocked_by"
		| "created_at"
		| "await_type"
		| "await_id"
		| "timeout"
		| "name"
		| "category"
		| "built_in_statuses"
		| "custom_statuses"
		| "commit"
		| "epic"
		| "total_children"
		| "closed_children"
		| "is_blocked"
		| "dependents"
		| "dependent_count"
		| "groups"
		| "group"
		| "count"
		| "database_path"
		| "branch"
		| "url"
		| "revision"
		| "peers"
		| "Peer"
		| "Status"
		| "LocalAhead"
		| "LocalBehind"
		| "ReachError"
		| "IssueID"
		| "DiffType"
		| "OldValue"
		| "NewValue"
		| "comments"
		| "comment_count"
		| "author"
		| "text"
		| "defer_until"
		| "due_at"
		| "estimated_minutes"
		| "spec_id"
		| "external_ref"
		| "would_delete_ids"]?: unknown;
};

const isRow = (value: unknown): value is Row => typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown, max: number): string => (typeof value === "string" ? value.slice(0, max) : "");

/** The rows of bd's answer `json`; throws where it is no JSON of either shape. */
function rowsOf(json: string): Row[] {
	const value: unknown = JSON.parse(json);
	const rows = isRow(value) ? value.issues : value;
	// An empty Go slice is written as null.
	if (rows === null) return [];
	if (!Array.isArray(rows)) throw new Error("no list of issues");
	return rows.filter(isRow);
}

const labelsOf = (row: Row): string[] =>
	(Array.isArray(row.labels) ? row.labels : []).map((each) => text(each, 200)).filter((each) => each !== "");

/** What bd says of the issues beside their list: what blocks each, which are ready, and what each status counts as. */
export type Standing = {
	readonly blockers: ReadonlyMap<string, readonly string[]>;
	readonly ready: ReadonlySet<string>;
	readonly categories: ReadonlyMap<string, Category>;
};

function gateOf(row: Row): Gate | null {
	if (text(row.issue_type, 60) !== "gate") return null;
	const type = text(row.await_type, 60);
	// bd writes a timer's length in nanoseconds, from when the gate was made.
	const until =
		Date.parse(text(row.created_at, 60)) + (typeof row.timeout === "number" ? row.timeout / 1e6 : Number.NaN);
	return {
		type,
		target: text(row.await_id, 300),
		until: type === "timer" && until >= 0 ? (Math.round(until) as EpochMs) : null,
	};
}

function issueOf(row: Row, standing: Standing): Issue | undefined {
	const id = text(row.id, 200);
	if (id === "") return undefined;
	const dependencies = Array.isArray(row.dependencies) ? row.dependencies.filter(isRow) : [];
	const above = dependencies.find((each) => each.type === "parent-child" && each.depends_on_id !== id);
	const parent = text(row.parent, 200) || text(above?.depends_on_id, 200);
	const priority = row.priority;
	const status = text(row.status, 60) || "open";
	return {
		id,
		title: text(row.title, 1_000),
		status,
		category: standing.categories.get(status) ?? "active",
		priority: Number.isInteger(priority) ? (priority as number) : 2,
		type: text(row.issue_type, 60),
		assignee: text(row.assignee, 200),
		parent: parent === "" ? null : parent,
		blockers: [...(standing.blockers.get(id) ?? [])],
		links: dependencies.flatMap((each) => {
			const to = text(each.depends_on_id, 300);
			const type = text(each.type, 60);
			return type === "parent-child" || type === "" || to === "" ? [] : [{ to, type }];
		}),
		labels: labelsOf(row),
		human: Array.isArray(row.labels) && row.labels.includes("human"),
		ready: standing.ready.has(id),
		gate: gateOf(row),
		created: text(row.created_at, 60),
		updated: text(row.updated_at, 60),
		started: text(row.started_at, 60),
		closed: text(row.closed_at, 60),
		due: text(row.due_at, 10),
		comments: typeof row.comment_count === "number" ? Math.max(0, Math.floor(row.comment_count)) : 0,
		childCount: 0,
		childDone: 0,
	};
}

/** The issues of an answer of bd's that lists them (`list`, `query`); `deferred`: those put off past `now`. */
export function parseList(
	json: string,
	standing: Standing,
	now = Date.now(),
): { issues: Issue[]; deferred: Set<string> } {
	const rows = rowsOf(json);
	const deferred = rows.filter((row) => Date.parse(text(row.defer_until, 60)) > now).map((row) => text(row.id, 200));
	return { issues: rows.flatMap((row) => issueOf(row, standing) ?? []), deferred: new Set(deferred) };
}

/** `bd epic status --json`'s answer: how many children each open epic has, closed ones too, and how many are closed. */
export function parseEpics(json: string): Map<string, { readonly children: number; readonly closed: number }> {
	const count = (value: unknown) => (typeof value === "number" ? Math.max(0, Math.floor(value)) : 0);
	return new Map(
		rowsOf(json).flatMap((row): [string, { children: number; closed: number }][] =>
			isRow(row.epic)
				? [[text(row.epic.id, 200), { children: count(row.total_children), closed: count(row.closed_children) }]]
				: [],
		),
	);
}

/** `bd blocked --flags --json`'s answer: the ids bd counts as blocked. */
export function parseFlags(json: string): Set<string> {
	return new Set(
		rowsOf(json)
			.filter((row) => row.is_blocked === true)
			.map((row) => text(row.id, 200)),
	);
}

/** `bd count --by-status --json`'s answer: how many issues have each status. */
export function parseCounts(json: string): Map<string, number> {
	const value: unknown = JSON.parse(json);
	if (!isRow(value)) throw new Error("no counts");
	return new Map(
		(Array.isArray(value.groups) ? value.groups.filter(isRow) : []).map((row) => [
			text(row.group, 60),
			typeof row.count === "number" ? row.count : 0,
		]),
	);
}

/** `bd show <id> --json`'s answer: the ids an issue relates to, and, where asked for, those that relate to it. */
export function parseRelated(json: string): { readonly ids: string[]; readonly dependents: number } | undefined {
	const [row] = rowsOf(json);
	if (row === undefined) return undefined;
	const ids = [row.dependencies, row.dependents].flatMap((list) =>
		(Array.isArray(list) ? list.filter(isRow) : []).map((each) => text(each.id, 200)),
	);
	return {
		ids: ids.filter((id) => id !== ""),
		dependents: typeof row.dependent_count === "number" ? row.dependent_count : 0,
	};
}

/** `bd blocked --json`'s answer: what blocks each blocked issue. */
export function parseBlocked(json: string): Map<string, string[]> {
	return new Map(
		rowsOf(json).map((row) => [
			text(row.id, 200),
			Array.isArray(row.blocked_by)
				? row.blocked_by.map((each) => text(each, 300)).filter((each) => each !== "")
				: [],
		]),
	);
}

/** `bd ready --json`'s answer: the ids of the issues ready to start. */
export function parseReady(json: string): Set<string> {
	return new Set(rowsOf(json).map((row) => text(row.id, 200)));
}

const CATEGORIES: readonly Category[] = ["active", "wip", "frozen", "done"];

/** `bd statuses --json`'s answer: what each status counts as, the project's own included. */
export function parseStatuses(json: string): Map<string, Category> {
	const value: unknown = JSON.parse(json);
	if (!isRow(value)) throw new Error("no statuses");
	const found = new Map<string, Category>();
	for (const list of [value.built_in_statuses, value.custom_statuses])
		for (const row of Array.isArray(list) ? list.filter(isRow) : [])
			found.set(text(row.name, 60), CATEGORIES.find((each) => each === row.category) ?? "active");
	return found;
}

/** One text field of an answer that is a single object; `undefined` where it isn't there. */
export function parseField(json: string, field: "commit" | "database_path" | "branch"): string | undefined {
	const value: unknown = JSON.parse(json);
	return (isRow(value) && text(value[field], 4_000)) || undefined;
}

/** The rarer fields as a person edits them: a day, minutes, and two references. */
const rarerOf = (row: Row) => ({
	due: text(row.due_at, 10),
	estimate:
		typeof row.estimated_minutes === "number" && row.estimated_minutes > 0 ? String(row.estimated_minutes) : "",
	spec: text(row.spec_id, 2_000),
	external: text(row.external_ref, 2_000),
});

/** `bd show <id> --json`'s answer; none where it names no issue. */
export function parseShow(json: string): IssueTexts | undefined {
	const [row] = rowsOf(json);
	if (row === undefined) return undefined;
	const texts = [row.description, row.design, row.acceptance_criteria, row.notes];
	return {
		description: text(row.description, TEXT_MAX),
		design: text(row.design, TEXT_MAX),
		acceptance: text(row.acceptance_criteria, TEXT_MAX),
		notes: text(row.notes, TEXT_MAX),
		closeReason: text(row.close_reason, TEXT_MAX),
		comments: (Array.isArray(row.comments) ? row.comments.filter(isRow) : []).slice(-COMMENTS_MAX).map((each) => ({
			id: text(each.id, 200),
			author: text(each.author, 200),
			text: text(each.text, TEXT_MAX),
			at: text(each.created_at, 60),
		})),
		...rarerOf(row),
		whole: texts.every((each) => typeof each !== "string" || each.length <= TEXT_MAX),
	};
}

/** `bd dolt remote list --json`'s answer. */
export function parseRemotes(json: string): { name: string; url: string }[] {
	const rows: unknown = JSON.parse(json);
	return (Array.isArray(rows) ? rows.filter(isRow) : [])
		.map((row) => ({ name: text(row.name, 200), url: text(row.url, 1_000) }))
		.filter(({ name, url }) => name !== "" && url !== "");
}

/** `bd federation status --json`'s answer on remote `name`: the changes waiting each way, and why it didn't answer. */
export function parseStanding(
	json: string,
	name: string,
): { readonly waiting: { readonly send: number; readonly get: number }; readonly error: string } | undefined {
	const value: unknown = JSON.parse(json);
	const peers = isRow(value) && Array.isArray(value.peers) ? value.peers.filter(isRow) : [];
	for (const peer of peers) {
		if (!isRow(peer.Status) || peer.Status.Peer !== name) continue;
		// -1 where bd couldn't tell.
		const count = (each: unknown) => (typeof each === "number" && each > 0 ? Math.floor(each) : 0);
		return {
			waiting: { send: count(peer.Status.LocalAhead), get: count(peer.Status.LocalBehind) },
			error: text(peer.ReachError, 4_000),
		};
	}
	return undefined;
}

/** The fields bd compares, as text. */
export type Values = { readonly [Name in Field]: string };

/** One issue's difference between two states: its values in each, none where it isn't in it. */
export type Difference = {
	readonly id: string;
	readonly title: string;
	readonly kind: "added" | "modified" | "removed";
	readonly from: Values | undefined;
	readonly to: Values | undefined;
};

/** bd leaves out what is empty, and a priority of 0 counts as that. */
const valuesOf = (row: Row): Values => ({
	title: text(row.title, 1_000),
	description: text(row.description, TEXT_MAX),
	status: text(row.status, 60),
	priority: String(typeof row.priority === "number" ? row.priority : 0),
});

/** `bd diff --json`'s answer; without a difference bd writes a sentence instead of JSON. */
export function parseDiff(json: string): Difference[] {
	if (/^\s*(No changes\b|$)/.test(json)) return [];
	const rows: unknown = JSON.parse(json);
	return (Array.isArray(rows) ? rows.filter(isRow) : []).flatMap((row): Difference[] => {
		const id = text(row.IssueID, 200);
		const from = isRow(row.OldValue) ? valuesOf(row.OldValue) : undefined;
		const to = isRow(row.NewValue) ? valuesOf(row.NewValue) : undefined;
		if (id === "" || (from === undefined && to === undefined)) return [];
		const kind = from === undefined ? "added" : to === undefined ? "removed" : "modified";
		return [{ id, title: (to ?? from)?.title ?? "", kind, from, to }];
	});
}

/** `bd show <id> --json`'s answer as a write needs it: its revision and the fields bd compares. */
export function parseRevision(json: string): { readonly revision: string; readonly values: Values } | undefined {
	const [row] = rowsOf(json);
	// A decimal in a string: too large for a number.
	const revision = row === undefined ? "" : text(row.revision, 40);
	return row === undefined || !/^-?\d+$/.test(revision) ? undefined : { revision, values: valuesOf(row) };
}

/** `bd show <id> --json`'s answer as an act needs it: how the issue stands, and its revision. */
export function parseHeld(json: string) {
	const [row] = rowsOf(json);
	const found = parseRevision(json);
	if (row === undefined || found === undefined) return undefined;
	return {
		revision: found.revision,
		type: text(row.issue_type, 60),
		status: text(row.status, 60) || "open",
		assignee: text(row.assignee, 200),
		priority: typeof row.priority === "number" ? row.priority : 0,
		defer: text(row.defer_until, 60),
		parent: text(row.parent, 200),
		comments: typeof row.comment_count === "number" ? row.comment_count : 0,
		labels: labelsOf(row),
		fields: {
			title: text(row.title, 1_000),
			type: text(row.issue_type, 60),
			// Whole, to compare with what a person saw: a cut text would pass for the same.
			description: text(row.description, Number.POSITIVE_INFINITY),
			acceptance: text(row.acceptance_criteria, Number.POSITIVE_INFINITY),
			design: text(row.design, Number.POSITIVE_INFINITY),
			notes: text(row.notes, Number.POSITIVE_INFINITY),
			...rarerOf(row),
		} satisfies Record<EditField, string>,
	};
}

/** `bd delete <id> --cascade --json`'s preview: the ids it would delete. */
export function parseDoomed(json: string): string[] {
	const value: unknown = JSON.parse(json);
	const ids = isRow(value) ? value.would_delete_ids : undefined;
	if (!Array.isArray(ids)) throw new Error("no preview");
	return ids.map((each) => text(each, 200)).filter((each) => each !== "");
}

/** The ids of the issues bd answers with. */
export function parseIds(json: string): string[] {
	return rowsOf(json)
		.map((row) => text(row.id, 200))
		.filter((id) => id !== "");
}
