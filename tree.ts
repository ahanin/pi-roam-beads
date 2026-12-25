// The issues as the pane shows them: the ones in progress, and the tree of parents and children under a scope and a
// search. Pure, so its rules are tested alone.
import type { Issue, Link } from "./contract.ts";

/** An issue in the tree: its children under the scope and search. */
export type Node = { readonly issue: Issue; readonly children: readonly Node[] };

/**
 * How far an issue is: of the issues at the ends of the tree under it (those without children), how many are closed. An
 * issue without children counts itself; under a closed issue all count as closed.
 */
export type Progress = { readonly closed: number; readonly total: number };

/** `open`: what isn't closed (and closed parents of it); `all`: everything. */
export type Scope = "open" | "all";

/** The issues by id, and each one's children. A parent that isn't listed, or that would close a loop, counts as none. */
export type Index = {
	readonly byId: ReadonlyMap<string, Issue>;
	readonly children: ReadonlyMap<string, readonly Issue[]>;
	readonly roots: readonly Issue[];
	readonly parentOf: (issue: Issue) => Issue | undefined;
	readonly progressOf: (issue: Issue) => Progress;
	/** The relations other issues hold to one: `to` is the other issue here. */
	readonly linksTo: ReadonlyMap<string, readonly Link[]>;
};

/** Ids by their number parts: `x-1.2` before `x-1.10`. */
const IDS = new Intl.Collator("en", { numeric: true });

const NOT_STARTED: Progress = { closed: 0, total: 1 };

/** Finished, as bd counts the status. */
export const isClosed = (issue: Issue): boolean => issue.category === "done";

/** Being worked on: bd counts a `blocked` status as that too, which is waiting. */
const isWorking = (issue: Issue) => issue.category === "wip" && issue.status !== "blocked";

/** The order of issues in a list: in progress first, closed last, then by priority, then by id. */
export function orderOf(a: Issue, b: Issue): number {
	const rank = (issue: Issue) => (isWorking(issue) ? 0 : isClosed(issue) ? 2 : 1);
	return rank(a) - rank(b) || a.priority - b.priority || IDS.compare(a.id, b.id);
}

export function indexOf(issues: readonly Issue[]): Index {
	const byId = new Map(issues.map((issue) => [issue.id, issue]));
	const parents = new Map<string, Issue>();
	for (const issue of issues) {
		const parent = issue.parent === null ? undefined : byId.get(issue.parent);
		if (parent === undefined) continue;
		let above: Issue | undefined = parent;
		while (above !== undefined && above.id !== issue.id) above = parents.get(above.id);
		if (above === undefined) parents.set(issue.id, parent);
	}
	const children = new Map<string, Issue[]>();
	const roots: Issue[] = [];
	for (const issue of [...issues].sort(orderOf)) {
		const parent = parents.get(issue.id);
		if (parent === undefined) roots.push(issue);
		else {
			const siblings = children.get(parent.id);
			if (siblings === undefined) children.set(parent.id, [issue]);
			else siblings.push(issue);
		}
	}
	const linksTo = new Map<string, Link[]>();
	for (const issue of issues)
		for (const { to, type } of issue.links) {
			const links = linksTo.get(to);
			if (links === undefined) linksTo.set(to, [{ to: issue.id, type }]);
			else links.push({ to: issue.id, type });
		}
	const progress = new Map<string, Progress>();
	const measure = (issue: Issue): Progress => {
		let closed = 0;
		let total = 0;
		for (const child of children.get(issue.id) ?? []) {
			const under = measure(child);
			closed += under.closed;
			total += under.total;
		}
		total = Math.max(total, 1);
		const measured = { closed: isClosed(issue) ? total : closed, total };
		progress.set(issue.id, measured);
		return measured;
	};
	for (const root of roots) measure(root);
	return {
		byId,
		children,
		roots,
		parentOf: (issue) => parents.get(issue.id),
		linksTo,
		progressOf: (issue) => progress.get(issue.id) ?? NOT_STARTED,
	};
}

/** `issue`'s parents, the topmost first. */
export function pathOf(index: Index, issue: Issue): Issue[] {
	const path: Issue[] = [];
	for (let above = index.parentOf(issue); above !== undefined; above = index.parentOf(above)) path.unshift(above);
	return path;
}

/** The issues in progress, the one started last first. */
export function inProgress(issues: readonly Issue[]): Issue[] {
	return issues.filter(isWorking).sort((a, b) => b.started.localeCompare(a.started) || orderOf(a, b));
}

/** What blocks `issue` now: the issues listed, and the names of what isn't (another project's work). */
export function blockersOf(index: Index, issue: Issue): { readonly here: Issue[]; readonly elsewhere: string[] } {
	const here: Issue[] = [];
	const elsewhere: string[] = [];
	for (const id of issue.blockers) {
		const blocker = index.byId.get(id);
		if (blocker === undefined) elsewhere.push(id);
		else here.push(blocker);
	}
	return { here, elsewhere };
}

/** The tree under `scope` and `search` (words in the id or title); a parent stays while a descendant of it does. */
export function treeOf(index: Index, scope: Scope, search: string): Node[] {
	const words = search.toLowerCase().split(/\s+/).filter(Boolean);
	const matches = (issue: Issue) => {
		if (scope === "open" && isClosed(issue)) return false;
		const text = `${issue.id} ${issue.title}`.toLowerCase();
		return words.every((word) => text.includes(word));
	};
	const nodes = (issues: readonly Issue[]): Node[] =>
		issues.flatMap((issue) => {
			const children = nodes(index.children.get(issue.id) ?? []);
			if (children.length === 0 && !matches(issue)) return [];
			return [{ issue, children }];
		});
	return nodes(index.roots);
}

/** The ids of the parents of what is in progress: open in the tree until the reader closes them. */
export function openAtFirst(index: Index, issues: readonly Issue[]): ReadonlySet<string> {
	return new Set(inProgress(issues).flatMap((issue) => pathOf(index, issue).map((above) => above.id)));
}
