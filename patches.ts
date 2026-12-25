// A person's own changes, shown before the next read confirms them. bd has made each one by then; only the list is behind.
// A patch stands until a read that began after the change was made. Pure, so its rules are tested alone.
import type { Act, Issue, IssueTexts, Undo } from "./contract.ts";

/** What a change left different: an issue's parts, a new issue, or one gone. */
export type Change =
	| { readonly kind: "changed"; readonly part: Partial<Issue>; readonly texts?: Partial<IssueTexts> }
	| { readonly kind: "made"; readonly issue: Issue }
	| { readonly kind: "gone" };

/** A change of issue `id`, made at `at`. */
export type Patch = { readonly id: string; readonly at: number; readonly change: Change };

/** `issues` as read at `readAt`, with the changes made since the read began. */
export function patched(issues: readonly Issue[], patches: readonly Patch[], readAt: number): readonly Issue[] {
	const late = patches.filter((patch) => patch.at >= readAt);
	if (late.length === 0) return issues;
	const byId = new Map(issues.map((issue) => [issue.id, issue]));
	for (const { id, change } of late) {
		if (change.kind === "gone") byId.delete(id);
		else if (change.kind === "made") byId.set(id, change.issue);
		else {
			const issue = byId.get(id);
			if (issue !== undefined) byId.set(id, { ...issue, ...change.part });
		}
	}
	return [...byId.values()];
}

/** Issue `id`'s texts as read at `readAt`, with the changes made since. */
export function patchedTexts(texts: IssueTexts, id: string, patches: readonly Patch[], readAt: number): IssueTexts {
	let now = texts;
	for (const patch of patches)
		if (patch.id === id && patch.at >= readAt && patch.change.kind === "changed" && patch.change.texts !== undefined)
			now = { ...now, ...patch.change.texts };
	return now;
}

const OPEN = { status: "open", category: "active" } as const;
const CLOSED = { status: "closed", category: "done", ready: false } as const;

/** How `issue` stands after `act` by `me`; what bd alone knows, such as what became ready, comes with the next read. */
export function after(issue: Issue, act: Act, me: string): Partial<Issue> {
	switch (act.kind) {
		case "comment":
			return { comments: issue.comments + 1 };
		case "answer":
			return { ...CLOSED, comments: issue.comments + 1 };
		case "approve":
		case "dismiss":
		case "close":
			return CLOSED;
		case "claim":
			return { status: "in_progress", category: "wip", assignee: me, ready: false };
		case "release":
			return { ...OPEN, assignee: "" };
		case "reopen":
		case "comeBack":
			return OPEN;
		case "defer":
			return { status: "deferred", category: "frozen", ready: false };
		case "assign":
			return { assignee: act.to };
		case "priority":
			return { priority: act.to };
	}
}

/** How `issue`, as it was before an act, stands once `undo` took that back. */
export const before = (issue: Issue, undo: Undo): Partial<Issue> => ({
	status: undo.status,
	category: issue.category,
	assignee: undo.assignee,
	priority: undo.priority,
	ready: issue.ready,
});
