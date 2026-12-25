// bd's JSON as the contract's issues. bd answers a bare array or `{ issues: [...] }` depending on its version and
// flags; both are read, and fields it leaves out take their empty values.
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import { type Category, type Gate, ISSUES_MAX, type Issue, type IssueTexts, TEXT_MAX } from "./contract.ts";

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
		| "database_path"]?: unknown;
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
		ready: standing.ready.has(id),
		gate: gateOf(row),
		updated: text(row.updated_at, 60),
		started: text(row.started_at, 60),
	};
}

/** `bd list --json`'s answer; past `ISSUES_MAX` the closed issues changed longest ago are left out. */
export function parseList(json: string, standing: Standing): { issues: Issue[]; cut: boolean } {
	const issues = rowsOf(json).flatMap((row) => issueOf(row, standing) ?? []);
	if (issues.length <= ISSUES_MAX) return { issues, cut: false };
	const closed = (issue: Issue) => (issue.category === "done" ? 1 : 0);
	issues.sort((a, b) => closed(a) - closed(b) || b.updated.localeCompare(a.updated));
	return { issues: issues.slice(0, ISSUES_MAX), cut: true };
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
export function parseField(json: string, field: "commit" | "database_path"): string | undefined {
	const value: unknown = JSON.parse(json);
	return (isRow(value) && text(value[field], 4_000)) || undefined;
}

/** `bd show <id> --json`'s answer; none where it names no issue. */
export function parseShow(json: string): IssueTexts | undefined {
	const [row] = rowsOf(json);
	if (row === undefined) return undefined;
	return {
		description: text(row.description, TEXT_MAX),
		design: text(row.design, TEXT_MAX),
		acceptance: text(row.acceptance_criteria, TEXT_MAX),
		notes: text(row.notes, TEXT_MAX),
		closeReason: text(row.close_reason, TEXT_MAX),
	};
}
