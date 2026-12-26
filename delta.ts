// What a pane is sent of a snapshot, and what it makes of it: the whole list, or only what differs from the version it has.
import type { Issue, IssuesRead } from "./contract.ts";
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

/** What a pane that has the version `known` is sent of `snapshot`. */
export function answerOf(snapshot: Snapshot, known: string | undefined): IssuesRead {
	const { version, issues, history, total, next, recentCut, attentionCut } = snapshot;
	if (version === known) return { kind: "same" };
	const coverage = { total, recentCut, attentionCut, ...(next === undefined ? {} : { next }) };
	const first = history.findIndex((step) => step.from === known);
	if (known !== undefined && first >= 0) {
		const since = history.slice(first);
		// What an issue did last counts: one removed and made again is a change.
		const touched = new Set(since.flatMap((step) => [...step.changed, ...step.removed]));
		const changed = issues.filter((issue) => touched.has(issue.id));
		for (const issue of changed) touched.delete(issue.id);
		// Past half of the list the list itself is as short.
		if (changed.length + touched.size <= issues.length / 2)
			return { kind: "changes", version, base: known, changed, removed: [...touched], ...coverage };
	}
	return { kind: "issues", version, issues: [...issues], ...coverage };
}

/** `issues` with `changes`; what is new comes last. */
export function applied(issues: readonly Issue[], { changed, removed }: Changes): Issue[] {
	const byId = new Map(issues.map((issue) => [issue.id, issue]));
	for (const id of removed) byId.delete(id);
	for (const issue of changed) byId.set(issue.id, issue);
	return [...byId.values()];
}

/** A list as a pane holds it. */
export type Held = Extract<IssuesRead, { kind: "issues" }>;

/**
 * What a pane that holds `had` makes of the answer `read`: the list, its own with what changed, or (no database, no bd)
 * the answer as it is. `same` and `changes` answer only the version the pane asked with, which is `had`'s.
 */
export function heldAfter(
	had: Held | undefined,
	read: IssuesRead,
): Held | Exclude<IssuesRead, { kind: "same" | "changes" | "issues" }> {
	if (read.kind === "same") return had!;
	if (read.kind !== "changes") return read;
	const { kind: _kind, base, changed, removed, ...coverage } = read;
	if (had?.version !== base) return had!;
	return { ...coverage, kind: "issues", issues: applied(had.issues, { changed, removed }) };
}
