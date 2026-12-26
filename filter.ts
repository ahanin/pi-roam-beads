// Finding issues: a view (which issues, and how they are laid out), words, and one value for each field a person filters by.
// Pure, so its rules are tested alone.
import type { Filter, Issue } from "./contract.ts";
import { type Index, isClosed, type Node, orderOf, startable, treeOf } from "./tree.ts";

/** What shows before a person asks for anything else. */
export const EVERYTHING_OPEN: Filter = { view: "open", words: "", type: "", priority: "", label: "", assignee: "" };

/** The fields filtered by one value each, in the order they show. */
export const FIELDS = ["type", "priority", "label", "assignee"] as const;

/** Whether `filter` narrows its view by anything. */
export const narrows = (filter: Filter): boolean =>
	filter.words.trim() !== "" || FIELDS.some((field) => filter[field] !== "");

export const sameFilter = (a: Filter, b: Filter): boolean =>
	a.view === b.view && a.words.trim() === b.words.trim() && FIELDS.every((field) => a[field] === b[field]);

/** What a filter leaves: a tree of parents and children, or a list in an order of its own. */
export type Found =
	| { readonly kind: "tree"; readonly nodes: readonly Node[]; readonly count: number }
	| { readonly kind: "list"; readonly issues: readonly Issue[]; readonly count: number };

/** The issues `filter` leaves; `inTexts`: the ids whose texts hold the words, which bd finds and the lists don't have. */
export function findIn(index: Index, issues: readonly Issue[], filter: Filter, inTexts: ReadonlySet<string>): Found {
	const words = filter.words.toLowerCase().split(/\s+/).filter(Boolean);
	// Those bd wasn't asked for count in the title and id alone.
	const asked = new Set(wordsInTexts(filter.words.toLowerCase()));
	const matches = (issue: Issue) => {
		if (filter.type !== "" && issue.type !== filter.type) return false;
		if (filter.priority !== "" && String(issue.priority) !== filter.priority) return false;
		if (filter.label !== "" && !issue.labels.includes(filter.label)) return false;
		if (filter.assignee !== "" && issue.assignee !== filter.assignee) return false;
		const text = `${issue.id} ${issue.title}`.toLowerCase();
		return words.every((word) => text.includes(word) || (inTexts.has(issue.id) && asked.has(word)));
	};
	const { view } = filter;
	if (view === "open" || view === "all") {
		const all = view === "all";
		const passing = new Set(issues.filter((issue) => (all || !isClosed(issue)) && matches(issue)));
		return { kind: "tree", nodes: treeOf(index, (issue) => passing.has(issue)), count: passing.size };
	}
	const list = issues.filter((issue) => inView(index, issue, view) && matches(issue));
	const by = {
		ready: orderOf,
		blocked: orderOf,
		due: (a: Issue, b: Issue) => a.due.localeCompare(b.due) || orderOf(a, b),
		closed: (a: Issue, b: Issue) => b.closed.localeCompare(a.closed),
	}[view];
	return { kind: "list", issues: list.sort(by), count: list.length };
}

function inView(index: Index, issue: Issue, view: "ready" | "blocked" | "due" | "closed"): boolean {
	switch (view) {
		case "ready":
			return startable(index, issue);
		case "blocked":
			return !isClosed(issue) && (issue.blockers.length > 0 || issue.status === "blocked");
		case "due":
			return !isClosed(issue) && issue.due !== "";
		case "closed":
			return isClosed(issue);
	}
}

/** The values each field takes among `issues`, for a person to pick from. */
export function choicesOf(issues: readonly Issue[]): { readonly [Field in (typeof FIELDS)[number]]: string[] } {
	const values = {
		type: new Set<string>(),
		priority: new Set<string>(),
		label: new Set<string>(),
		assignee: new Set<string>(),
	};
	for (const issue of issues) {
		values.type.add(issue.type);
		values.priority.add(String(issue.priority));
		for (const label of issue.labels) values.label.add(label);
		values.assignee.add(issue.assignee);
	}
	const sorted = (set: Set<string>) => [...set].filter((each) => each !== "").sort((a, b) => a.localeCompare(b));
	return {
		type: sorted(values.type),
		priority: sorted(values.priority),
		label: sorted(values.label),
		assignee: sorted(values.assignee),
	};
}

/** The fewest characters a word is looked for with inside texts: shorter ones are in nearly all of them. */
const WORD_MIN = 3;
const WORDS_MAX = 8;

/** The words worth looking for in texts: those long enough to tell anything apart. */
export function wordsInTexts(words: string): string[] {
	return words
		.split(/\s+/)
		.filter((word) => word.length >= WORD_MIN)
		.slice(0, WORDS_MAX);
}

/** A word that may begin an id: bd then finds the issue by it too, as it can't inside one. */
const ID_LIKE = /^[\p{L}\p{N}]+-[\p{L}\p{N}._-]*$/u;

export const quoted = (value: string) => `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

/** `words` as a question in bd's query language: each in the title, the description or the notes, or beginning the id. */
export function queryOf(words: readonly string[]): string {
	return words
		.map((word) => {
			const value = quoted(word);
			const id = ID_LIKE.test(word) ? ` OR id="${word}*"` : "";
			return `(title=${value} OR description=${value} OR notes=${value}${id})`;
		})
		.join(" AND ");
}
