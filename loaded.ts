// What a pane reads beside the list, on demand: pages of history and of a search, and what one issue relates to. All of it
// follows the looks (`Again`). The done issues these bring show like the others, for as long as the question that brought
// them is asked, or nothing changed since; the list, where it has one, says how it stands.
import type { Context } from "@earendil-works/pi-roam/v1";
import { createContext, type RefObject, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Issue, IssuePage } from "./contract.ts";
import { Turns } from "./looker.ts";
import { type Patch, patched } from "./patches.ts";
import { type Again, type Read, useRead } from "./use-issues.ts";

/** What one question brought: its done issues, as of `at` and `stamp`. */
type Kept = {
	readonly rows: readonly Issue[];
	readonly at: number;
	readonly stamp: string | undefined;
	/** It is still asked, where `place` is. */
	readonly active: boolean;
	readonly place: RefObject<HTMLElement | null> | undefined;
	/** Newer answers stood without these rows, so they count only where they came from, until they are read again. */
	readonly past: boolean;
};

type Keep = (question: string, part: Partial<Kept>) => void;

export const Loaded = createContext<Again & { readonly keep: Keep }>({
	stamp: "",
	retry: 0,
	turns: new Turns(),
	place: { current: null },
	keep: () => {},
});

const NOTHING: Kept = { rows: [], at: 0, stamp: undefined, active: false, place: undefined, past: false };

/**
 * The done issues the questions brought, with the person's own changes since, and keeping more. Those from before `stamp`
 * count until all that is asked at `place`, the one that shows, is read again.
 */
export function useKept(
	stamp: string,
	place: Kept["place"],
	patches: readonly Patch[],
): { readonly older: readonly Issue[]; readonly keep: Keep } {
	const [kept, setKept] = useState<ReadonlyMap<string, Kept>>(new Map());
	const [keep] = useState<Keep>(() => (question: string, part: Partial<Kept>) => {
		setKept((before) => new Map(before).set(question, { ...NOTHING, ...before.get(question), ...part }));
	});
	const waiting = [...kept.values()].some((each) => each.active && each.place === place && each.stamp !== stamp);
	useEffect(() => {
		if (waiting) return;
		setKept((before) => {
			const old = [...before].filter(([, each]) => each.stamp !== stamp && !each.past);
			if (old.length === 0) return before;
			const next = new Map(before);
			for (const [question, each] of old)
				if (each.active) next.set(question, { ...each, past: true });
				else next.delete(question);
			return next;
		});
	}, [waiting, stamp]);
	const older = useMemo(() => {
		const all = [...kept.values()];
		const old = all.filter(
			(each) => waiting && each.stamp !== stamp && (!each.past || (each.active && each.place === place)),
		);
		// The newer ones last, as they have the last word.
		const byId = new Map<string, Issue>();
		for (const { rows, at } of [...old, ...all.filter((each) => each.stamp === stamp)]) {
			const ids = new Set(rows.map((issue) => issue.id));
			const own = patches.filter((patch) => ids.has(patch.id));
			for (const id of ids) byId.delete(id);
			for (const issue of patched(rows, own, at)) byId.set(issue.id, issue);
		}
		return [...byId.values()];
	}, [kept, waiting, stamp, place, patches]);
	return { older, keep };
}

/** `useRead`, following the looks. */
export function useOnDemand<T>(key: string, load: (ctx: Context) => Promise<T>): Read<T> {
	const again = useContext(Loaded);
	return useRead(key, load, again.retry, again);
}

/** Keeps the done ones of `rows`, what `read` answered to `question` (`""`: nothing is asked). */
export function useKeep(question: string, rows: readonly Issue[] | undefined, { at, stamp }: Read<unknown>): void {
	const { keep, place } = useContext(Loaded);
	const key = `${useId()} ${question}`;
	const asked = question !== "";
	useEffect(() => {
		if (!asked) return;
		keep(key, { active: true, place });
		return () => keep(key, { active: false });
	}, [key, asked, keep, place]);
	useEffect(() => {
		if (rows === undefined) return;
		keep(key, { rows: rows.filter((issue) => issue.category === "done"), at: at ?? 0, stamp, past: false });
	}, [key, rows, at, stamp, keep]);
}

/** How long words stand still before bd looks for them: a look keeps the agents out meanwhile. */
const PAUSE_MS = 600;

/** `words` once they stood still; `""` at once. */
export function useStill(words: string): string {
	const [still, setStill] = useState("");
	useEffect(() => {
		const timer = setTimeout(() => setStill(words), PAUSE_MS);
		return () => clearTimeout(timer);
	}, [words]);
	return words === "" ? "" : still;
}

export type Pages = {
	/** What the pages read so far hold; none until the first answered for just this. */
	readonly issues: readonly Issue[] | undefined;
	readonly total: number | undefined;
	/** There is a further page. */
	readonly further: boolean;
	readonly more: () => void;
	readonly loading: boolean;
	readonly error: string | undefined;
};

/** The pages `ask` answers, the first at once while `what` names something (`""`: nothing), a further one with each `more`. */
export function usePages(what: string, ask: (cursor: string | undefined, ctx: Context) => Promise<IssuePage>): Pages {
	const { stamp } = useContext(Loaded);
	// `asked` counts the asks for more: one after a failure reads the same page again.
	const [wanted, setWanted] = useState({ what, pages: 1, asked: 0 });
	const { pages, asked } = wanted.what === what ? wanted : { pages: 1, asked: 0 };
	const have = useRef<{
		base: string;
		issues: Issue[];
		next: string | undefined;
		total: number | undefined;
		pages: number;
	}>(undefined);
	const base = `${what}\n${stamp}`;
	const readOn = async (ctx: Context) => {
		if (what === "") return undefined;
		let read = have.current?.base === base ? have.current : undefined;
		while (read === undefined || (read.pages < pages && read.next !== undefined)) {
			const page: IssuePage = await ask(read?.next, ctx);
			read = {
				base,
				issues: [...(read?.issues ?? []), ...page.issues],
				next: page.next,
				total: read === undefined ? page.total : read.total,
				pages: (read?.pages ?? 0) + 1,
			};
		}
		have.current = read;
		return { what, pages, read };
	};
	const answer = useOnDemand(what === "" ? "" : `${what}\n${pages} ${asked}`, readOn);
	const { value, error } = answer;
	const shown = value?.what === what ? value.read : undefined;
	useKeep(what, shown?.issues, answer);
	return {
		issues: shown?.issues,
		total: shown?.total,
		further: shown?.next !== undefined,
		more: () => setWanted({ what, pages: (shown?.pages ?? 0) + 1, asked: asked + 1 }),
		loading: what !== "" && error === undefined && (value?.what !== what || value.pages < pages),
		error,
	};
}
