// An issue's relations as a person reads them, from both sides, and the ones a person may make. Pure, so its rules are
// tested alone.
import type { Issue, Relate } from "./contract.ts";
import type { Index } from "./tree.ts";

/** How another issue stands to the shown one. */
export type Relation =
	| "partOf"
	| "blockedBy"
	| "blocks"
	| "foundDuring"
	| "found"
	| "duplicateOf"
	| "duplicates"
	| "replacedBy"
	| "replaces"
	| "related";

/** One relation: to an issue here, or to what `id` names elsewhere; `remove` takes it away, where a person may. */
export type Related = {
	readonly id: string;
	readonly issue: Issue | undefined;
	readonly remove: Relate | undefined;
};

/** The groups in the order they show: what decides about starting comes first. */
const ORDER: readonly Relation[] = [
	"partOf",
	"blockedBy",
	"blocks",
	"foundDuring",
	"found",
	"duplicateOf",
	"duplicates",
	"replacedBy",
	"replaces",
	"related",
];

/** bd's words for a relation, seen from the issue that holds it and from the other one. */
const SIDES: { readonly [Type in string]?: readonly [Relation, Relation] } = {
	blocks: ["blockedBy", "blocks"],
	"conditional-blocks": ["blockedBy", "blocks"],
	"waits-for": ["blockedBy", "blocks"],
	"discovered-from": ["foundDuring", "found"],
	duplicates: ["duplicateOf", "duplicates"],
	supersedes: ["replacedBy", "replaces"],
};

export function relationsOf(index: Index, issue: Issue): [Relation, Related[]][] {
	const groups = new Map<Relation, Map<string, Related>>();
	const put = (relation: Relation, id: string, remove: Relate | undefined) => {
		const group = groups.get(relation) ?? new Map<string, Related>();
		groups.set(relation, group);
		// Relations that go both ways are held by both.
		if (!group.has(id)) group.set(id, { id, issue: index.byId.get(id), remove });
	};
	if (issue.parent !== null) put("partOf", issue.parent, { kind: "move", id: issue.id, was: issue.parent, to: "" });
	const own = new Map(issue.links.map((link) => [link.to, link]));
	// What bd says blocks it now; one it holds no relation to blocks its parent, and is changed there.
	for (const id of issue.blockers) {
		const link = own.get(id);
		put("blockedBy", id, link && { kind: "remove", from: issue.id, to: id, type: link.type });
	}
	for (const { to, type } of issue.links)
		put(SIDES[type]?.[0] ?? "related", to, { kind: "remove", from: issue.id, to, type });
	for (const { to: from, type } of index.linksTo.get(issue.id) ?? [])
		put(SIDES[type]?.[1] ?? "related", from, { kind: "remove", from, to: issue.id, type });
	return ORDER.flatMap((relation) => {
		const group = groups.get(relation);
		return group === undefined ? [] : [[relation, [...group.values()]] as [Relation, Related[]]];
	});
}

/** The relations a person makes from an issue, the likeliest first. */
export const MADE = ["blockedBy", "blocks", "partOf", "related", "foundDuring", "duplicateOf", "replacedBy"] as const;

/** Making `issue` stand as `relation` to `other`. */
export function relateTo(issue: Issue, relation: (typeof MADE)[number], other: Issue): Relate {
	const add = (from: Issue, to: Issue, type: string): Relate => ({ kind: "add", from: from.id, to: to.id, type });
	const { status, assignee, priority } = issue;
	const close = (as: "duplicates" | "supersedes"): Relate => ({
		kind: "close",
		id: issue.id,
		to: other.id,
		as,
		seen: { status, assignee, priority },
	});
	switch (relation) {
		case "blockedBy":
			return add(issue, other, "blocks");
		case "blocks":
			return add(other, issue, "blocks");
		case "related":
			return add(issue, other, "relates-to");
		case "foundDuring":
			return add(issue, other, "discovered-from");
		case "partOf":
			return { kind: "move", id: issue.id, was: issue.parent ?? "", to: other.id };
		case "duplicateOf":
			return close("duplicates");
		case "replacedBy":
			return close("supersedes");
	}
}

/** Issues to relate `issue` to that match `search`, the open and the like-named first; never itself or what is under it. */
export function candidates(index: Index, issue: Issue, search: string, most: number): Issue[] {
	const words = search.toLowerCase().split(/\s+/).filter(Boolean);
	if (words.length === 0) return [];
	const inside = (each: Issue) => {
		for (let above: Issue | undefined = each; above !== undefined; above = index.parentOf(above))
			if (above.id === issue.id) return true;
		return false;
	};
	const rank = (each: Issue) => (each.id.toLowerCase() === words[0] ? 0 : 2) + (each.category === "done" ? 1 : 0);
	return [...index.byId.values()]
		.filter((each) => {
			const text = `${each.id} ${each.title}`.toLowerCase();
			return each.gate === null && words.every((word) => text.includes(word)) && !inside(each);
		})
		.sort((a, b) => rank(a) - rank(b) || b.updated.localeCompare(a.updated))
		.slice(0, most);
}
