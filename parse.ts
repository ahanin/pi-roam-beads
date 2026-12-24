// bd's JSON as the contract's issues. bd answers a bare array or `{ issues: [...] }` depending on its version and
// flags; both are read, and fields it leaves out take their empty values.
import { ISSUES_MAX, type Issue, type IssuesRead, type IssueTexts, TEXT_MAX } from "./contract.ts";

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
		| "close_reason"]?: unknown;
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

function issueOf(row: Row): Issue | undefined {
	const id = text(row.id, 200);
	if (id === "") return undefined;
	const dependencies = Array.isArray(row.dependencies) ? row.dependencies.filter(isRow) : [];
	const targets = (type: string) =>
		dependencies
			.filter((each) => each.type === type)
			.map((each) => text(each.depends_on_id, 200))
			.filter((each) => each !== "" && each !== id);
	const parent = text(row.parent, 200) || targets("parent-child")[0];
	const priority = row.priority;
	return {
		id,
		title: text(row.title, 1_000),
		status: text(row.status, 60) || "open",
		priority: Number.isInteger(priority) ? (priority as number) : 2,
		type: text(row.issue_type, 60),
		assignee: text(row.assignee, 200),
		parent: parent ?? null,
		blockers: targets("blocks"),
		updated: text(row.updated_at, 60),
		started: text(row.started_at, 60),
	};
}

/** `bd list --json`'s answer; past `ISSUES_MAX` the closed issues changed longest ago are left out. */
export function parseList(json: string): Extract<IssuesRead, { kind: "issues" }> {
	const issues = rowsOf(json).flatMap((row) => issueOf(row) ?? []);
	if (issues.length <= ISSUES_MAX) return { kind: "issues", issues, cut: false };
	const closed = (issue: Issue) => (issue.status === "closed" ? 1 : 0);
	issues.sort((a, b) => closed(a) - closed(b) || b.updated.localeCompare(a.updated));
	return { kind: "issues", issues: issues.slice(0, ISSUES_MAX), cut: true };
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
