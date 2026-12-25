// The Now page's model: what needs a person, the work under way by stream, and the other streams. A stream is an epic with
// the issues nearest to it; what lies in no epic is a stream of its own. Pure, so its rules are tested alone.
import type { Issue } from "./contract.ts";
import { type Index, inProgress, isClosed, orderOf } from "./tree.ts";

/** Work that hasn't changed for this long is quiet. An expired lease says nothing: most agents never renew theirs. */
export const QUIET_MS = 2 * 60 * 60_000;

/** How far back "since yesterday" reaches. */
export const RECENT_MS = 24 * 60 * 60_000;

/** One stream: its epic (`undefined`: the issues in none), and its own issues by how they stand. */
export type Stream = {
	readonly epic: Issue | undefined;
	/** In progress, the last changed first; an epic claimed as a whole isn't among them. */
	readonly working: readonly Issue[];
	/** Ready to start, the most urgent first. */
	readonly next: readonly Issue[];
	/** Closed or made since yesterday, the latest first. */
	readonly finished: readonly Issue[];
	readonly made: readonly Issue[];
};

/** What waits for a person: a question or a gate, and how many issues wait behind it. */
export type Need = { readonly issue: Issue; readonly holds: number };

export type Now = {
	readonly needs: readonly Need[];
	/** The streams somebody works on, the last changed first. */
	readonly active: readonly Stream[];
	/** The other open epics, the last changed first; one inside another of them isn't repeated. */
	readonly others: readonly Stream[];
	/** The issues in no epic, while nobody works on them; none where there are none to start. */
	readonly loose: Stream | undefined;
	readonly inProgress: number;
	readonly quiet: number;
};

const isEpic = (issue: Issue) => issue.type === "epic";

/** The epic nearest above `issue`. */
export function epicOf(index: Index, issue: Issue): Issue | undefined {
	let above = index.parentOf(issue);
	while (above !== undefined && !isEpic(above)) above = index.parentOf(above);
	return above;
}

/** When `issue` last changed; long ago where bd doesn't say. */
const changedAt = (issue: Issue) => Date.parse(issue.updated) || 0;

/** How long `issue` has been quiet at `now`; none while it isn't. */
export function quietFor(issue: Issue, now: number): number | undefined {
	const for_ = now - changedAt(issue);
	return for_ >= QUIET_MS ? for_ : undefined;
}

const needsPerson = (issue: Issue) => !isClosed(issue) && (issue.human || issue.gate?.type === "human");

export function nowOf(index: Index, issues: readonly Issue[], now: number): Now {
	const held = new Map<string, number>();
	for (const issue of issues) for (const id of issue.blockers) held.set(id, (held.get(id) ?? 0) + 1);
	const needs = issues
		.filter(needsPerson)
		.map((issue) => ({ issue, holds: held.get(issue.id) ?? 0 }))
		// Gates first, as work stands still behind them, then what holds up most, then the longest waiting.
		.sort(
			(a, b) =>
				Number(b.issue.gate !== null) - Number(a.issue.gate !== null) ||
				b.holds - a.holds ||
				a.issue.created.localeCompare(b.issue.created),
		);
	const byLatest = (a: Issue, b: Issue) => changedAt(b) - changedAt(a);
	const all = inProgress(issues).filter((issue) => !needsPerson(issue));

	const parts = new Map<string, { working: Issue[]; next: Issue[]; finished: Issue[]; made: Issue[] }>();
	const partOf = (id: string) => {
		const part = parts.get(id) ?? { working: [], next: [], finished: [], made: [] };
		parts.set(id, part);
		return part;
	};
	const NONE = "";
	const recent = (time: string) => now - (Date.parse(time) || 0) < RECENT_MS;
	for (const issue of issues) {
		if (isEpic(issue) || issue.gate !== null || needsPerson(issue)) continue;
		const part = partOf(epicOf(index, issue)?.id ?? NONE);
		if (isClosed(issue)) {
			if (recent(issue.closed)) part.finished.push(issue);
			continue;
		}
		if (recent(issue.created)) part.made.push(issue);
		// A parent is ready before its children are done, but it is them one starts with.
		if (issue.ready && !(index.children.get(issue.id) ?? []).some((child) => !isClosed(child))) part.next.push(issue);
	}
	for (const issue of all) if (!isEpic(issue)) partOf(epicOf(index, issue)?.id ?? NONE).working.push(issue);
	const streamOf = (epic: Issue | undefined): Stream => {
		const part = partOf(epic?.id ?? NONE);
		return {
			epic,
			working: part.working.sort(byLatest),
			next: part.next.sort(orderOf),
			finished: part.finished.sort(byLatest),
			made: part.made.sort(byLatest),
		};
	};

	const claimed = new Set(all.filter(isEpic).map((issue) => issue.id));
	const isActive = (epic: Issue) => claimed.has(epic.id) || partOf(epic.id).working.length > 0;
	const epics = issues.filter((issue) => isEpic(issue) && !needsPerson(issue));
	const latest = (stream: Stream) =>
		Math.max(
			...stream.working.map(changedAt),
			stream.epic !== undefined && stream.working.length === 0 ? changedAt(stream.epic) : 0,
		);
	const loose = streamOf(undefined);
	const active = [...epics.filter(isActive).map(streamOf), ...(loose.working.length > 0 ? [loose] : [])].sort(
		(a, b) => latest(b) - latest(a),
	);
	const idle = epics.filter((epic) => !isClosed(epic) && !isActive(epic));
	const idleIds = new Set(idle.map((epic) => epic.id));
	const inside = (epic: Issue) => {
		for (let above = index.parentOf(epic); above !== undefined; above = index.parentOf(above))
			if (idleIds.has(above.id)) return true;
		return false;
	};
	/** The latest change of an epic or anything under it. */
	const touched = (issue: Issue): number =>
		Math.max(changedAt(issue), ...(index.children.get(issue.id) ?? []).map(touched));
	const others = idle
		.filter((epic) => !inside(epic))
		.map((epic) => ({ epic, at: touched(epic) }))
		.sort((a, b) => b.at - a.at)
		.map(({ epic }) => streamOf(epic));
	return {
		needs,
		active,
		others,
		loose: loose.working.length === 0 && loose.next.length > 0 ? loose : undefined,
		inProgress: all.length,
		quiet: all.filter((issue) => quietFor(issue, now) !== undefined).length,
	};
}
