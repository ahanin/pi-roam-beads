// What a pane is sent of a snapshot, and what it makes of it: the whole list, or only what differs from the version it has.
import { type Issue, type IssuesRead, LIST_PAGE } from "./contract.ts";
import type { Snapshot } from "./reader.ts";

/** The most states back a pane is sent changes from; further behind it gets the whole list. */
export const HISTORY_MAX = 20;

/** How one state differs from the one before, `from`. */
export type Step = { readonly from: string; readonly changed: readonly string[]; readonly removed: readonly string[] };

export type Changes = { readonly changed: readonly Issue[]; readonly removed: readonly string[] };

/** The step from the state `from`, which held `before`, to `after`. */
export function stepFrom(from: string, before: readonly Issue[], after: readonly Issue[]): Step {
	const had = new Map(before.map((issue) => [issue.id, JSON.stringify(issue)]));
	const changed = after.filter((issue) => had.get(issue.id) !== JSON.stringify(issue)).map((issue) => issue.id);
	const stays = new Set(after.map((issue) => issue.id));
	return { from, changed, removed: before.filter((issue) => !stays.has(issue.id)).map((issue) => issue.id) };
}

/** A page of the list: the issues after `after` by id, so a change between two pages moves none past the cursor. */
function pageOf(snapshot: Snapshot, after: string | undefined): IssuesRead {
	const { version, issues, total, recentCut, attentionCut } = snapshot;
	// One page is the list as it is.
	const sorted =
		after === undefined && issues.length <= LIST_PAGE
			? issues
			: [...issues].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
	const from = after === undefined ? sorted : sorted.filter((issue) => issue.id > after);
	const page = from.slice(0, LIST_PAGE);
	const next = from.length > page.length ? page.at(-1)?.id : undefined;
	const coverage = { total, recentCut, attentionCut };
	return { kind: "issues", version, issues: page, ...coverage, ...(next === undefined ? {} : { next }) };
}

/**
 * What a pane that has the version `known` is sent of `snapshot`; `after`: the next page of the list it is being sent,
 * after that id. A pane that has all pages asks with the first one's version for what changed meanwhile.
 */
export function answerOf(snapshot: Snapshot, known: string | undefined, after?: string): IssuesRead {
	if (after !== undefined) return pageOf(snapshot, after);
	const { version, issues, history, total, recentCut, attentionCut } = snapshot;
	if (version === known) return { kind: "same" };
	const first = history.findIndex((step) => step.from === known);
	if (known !== undefined && first >= 0) {
		const since = history.slice(first);
		// What an issue did last counts: one removed and made again is a change.
		const touched = new Set(since.flatMap((step) => [...step.changed, ...step.removed]));
		const changed = issues.filter((issue) => touched.has(issue.id));
		for (const issue of changed) touched.delete(issue.id);
		// Past half of the list, or past a page, the list itself is as short or can be sent in pages.
		if (changed.length + touched.size <= Math.min(issues.length / 2, LIST_PAGE))
			return {
				kind: "changes",
				version,
				base: known,
				changed,
				removed: [...touched],
				total,
				recentCut,
				attentionCut,
			};
	}
	return pageOf(snapshot, undefined);
}

/** `issues` with `changes`; what is new comes last. */
export function applied(issues: readonly Issue[], { changed, removed }: Changes): Issue[] {
	const byId = new Map(issues.map((issue) => [issue.id, issue]));
	for (const id of removed) byId.delete(id);
	for (const issue of changed) byId.set(issue.id, issue);
	return [...byId.values()];
}

/** A list as a pane holds it. */
export type Held = Omit<Extract<IssuesRead, { kind: "issues" }>, "next">;

/**
 * Reads the issues with `list` for a pane that holds `had`: what changed since, or the list, all its pages, and then what
 * changed while they were read. Another kind of answer (no database, no bd) is answered as it is.
 */
export async function readWith(
	list: (known: string | undefined, after?: string) => Promise<IssuesRead>,
	had: Held | undefined,
): Promise<Held | Exclude<IssuesRead, { kind: "same" | "changes" | "issues" }>> {
	/** `held` with `read`, where that is what changed since it. */
	const onto = (held: Held, read: IssuesRead): Held => {
		if (read.kind !== "changes" || read.base !== held.version) return held;
		const { kind: _kind, base: _base, changed, removed, ...coverage } = read;
		return { ...held, ...coverage, issues: applied(held.issues, { changed, removed }) };
	};
	const read = await list(had?.version);
	// `same` and `changes` answer only a version the pane has, so there is one held.
	if (read.kind === "same" || read.kind === "changes") return onto(had!, read);
	if (read.kind !== "issues") return read;
	const { next, ...first } = read;
	if (next === undefined) return first;
	const issues = [...first.issues];
	for (let after: string | undefined = next; after !== undefined; ) {
		const page = await list(undefined, after);
		if (page.kind !== "issues") throw new Error("beads: the list ended early");
		issues.push(...page.issues);
		after = page.next;
	}
	const held = { ...first, issues };
	return onto(held, await list(held.version));
}
