// The order of work before an issue can start: what blocks it, what blocks that, and so on, as steps. The issues of one
// step can go side by side; the longest chain is what decides. Pure, so its rules are tested alone.
import type { Issue } from "./contract.ts";
import { type Index, isClosed } from "./tree.ts";

export type Order = {
	/** What can start now, then what follows it, up to what blocks the issue itself. */
	readonly steps: readonly (readonly Issue[])[];
	/** The issues of one longest chain. */
	readonly longest: ReadonlySet<string>;
};

export function orderBefore(index: Index, issue: Issue): Order {
	const blockers = new Map<string, readonly Issue[]>();
	/** What blocks `each` itself; a blocked parent stands for what blocks the parent. */
	const blockersOf = (each: Issue, seen: ReadonlySet<string> = new Set()): readonly Issue[] => {
		const known = blockers.get(each.id);
		if (known !== undefined) return known;
		const found = new Set<Issue>();
		const inside = new Set([...seen, each.id]);
		for (const id of each.blockers) {
			const blocker = index.byId.get(id);
			if (blocker === undefined || isClosed(blocker) || inside.has(id)) continue;
			if (id === each.parent) for (const above of blockersOf(blocker, inside)) found.add(above);
			else found.add(blocker);
		}
		const list = [...found];
		blockers.set(each.id, list);
		return list;
	};
	const depths = new Map<string, number>();
	/** How many steps come before `each`; what stands in a circle counts as none, so it ends. */
	const depthOf = (each: Issue): number => {
		const known = depths.get(each.id);
		if (known !== undefined) return known;
		depths.set(each.id, 0);
		const before = blockersOf(each).map(depthOf);
		const depth = before.length === 0 ? 0 : 1 + Math.max(...before);
		depths.set(each.id, depth);
		return depth;
	};
	const steps: Issue[][] = Array.from({ length: depthOf(issue) }, () => []);
	const placed = new Set<string>([issue.id]);
	const place = (each: Issue) => {
		for (const blocker of blockersOf(each)) {
			if (placed.has(blocker.id)) continue;
			placed.add(blocker.id);
			steps[depthOf(blocker)]?.push(blocker);
			place(blocker);
		}
	};
	place(issue);
	const longest = new Set<string>();
	for (let each: Issue | undefined = issue; each !== undefined; ) {
		const wanted: number = depthOf(each) - 1;
		each = blockersOf(each).find((blocker) => depthOf(blocker) === wanted && !longest.has(blocker.id));
		if (each !== undefined) longest.add(each.id);
	}
	return { steps, longest };
}
