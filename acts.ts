// Which actions an issue offers: two at most beside each other, the rest under More. Pure, so its rules are tested alone.
import type { Act, Issue } from "./contract.ts";
import { type Index, isClosed } from "./tree.ts";

export type ActKind = Act["kind"];

/** The actions offered at once, the likeliest first, and those under More. */
export type Offer = { readonly first: readonly ActKind[]; readonly more: readonly ActKind[] };

/** Whether `issue` is a question for a person, which an answer closes. */
export const isQuestion = (issue: Issue): boolean => issue.human && issue.gate === null && !isClosed(issue);

/** What `me` may do with `issue`, as it stands. */
export function offerOf(issue: Issue, index: Index, me: string): Offer {
	if (isClosed(issue)) return { first: ["reopen"], more: ["comment"] };
	// A gate of another kind opens by itself: letting it through is there, and not in the way.
	if (issue.gate !== null)
		return issue.gate.type === "human"
			? { first: ["approve"], more: ["comment"] }
			: { first: [], more: ["approve", "comment"] };
	if (isQuestion(issue)) return { first: ["answer"], more: ["dismiss", "comment", "assign", "priority"] };
	const rest = ["close", "defer", "assign", "priority"] as const;
	const without = (...kinds: ActKind[]) => rest.filter((kind) => !kinds.includes(kind));
	if (issue.status === "deferred") return { first: ["comeBack", "comment"], more: rest };
	if (issue.status === "in_progress")
		return issue.assignee === me
			? { first: ["close", "comment"], more: ["release", ...without("close", "assign")] }
			: // Theirs: assigning it to another is releasing it first.
				{ first: ["comment", "close"], more: ["release", "priority"] };
	const children = index.children.get(issue.id) ?? [];
	if (children.length > 0)
		return children.every(isClosed)
			? { first: ["close", "comment"], more: without("close") }
			: { first: ["comment"], more: without("close") };
	if (issue.assignee !== "" && issue.assignee !== me) return { first: ["comment"], more: rest };
	if (issue.blockers.length > 0) return { first: ["comment"], more: ["claim", ...rest] };
	return issue.category === "active"
		? { first: ["claim", "comment"], more: rest }
		: { first: ["comment", "close"], more: ["claim", ...without("close")] };
}
