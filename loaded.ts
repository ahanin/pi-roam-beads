// What a pane reads beside the list, on demand: pages of history and of a search, and what one issue relates to. The done
// issues these bring are kept, so they show like the others; the list, where it has one, says how it stands.
import type { Context } from "@earendil-works/pi-roam/v1";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { Issue, IssuePage } from "./contract.ts";
import { useRead } from "./use-issues.ts";

/** Keeps `rows`; of the ids `asked`, those not among them are gone. */
export type Load = (rows: readonly Issue[], asked?: readonly string[]) => void;

export type Loaded = {
	readonly load: Load;
	/** Another one when anything may have changed, what is done too. */
	readonly stamp: string;
};

export const LoadedIssues = createContext<Loaded>({ load: () => {}, stamp: "" });

/** The done issues kept, and keeping more. */
export function useKept(): { readonly kept: ReadonlyMap<string, Issue>; readonly load: Load } {
	const [kept, setKept] = useState<ReadonlyMap<string, Issue>>(new Map());
	const [load] = useState<Load>(() => (rows: readonly Issue[], asked: readonly string[] = []) => {
		setKept((before) => {
			const next = new Map(before);
			for (const id of asked) next.delete(id);
			for (const issue of rows) if (issue.category === "done") next.set(issue.id, issue);
			return next;
		});
	});
	return { kept, load };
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

/**
 * The pages `ask` answers, the first at once while `what` names something (`""`: nothing is asked), a further one with each
 * `more`. They are read again when the issues may have changed.
 */
export function usePages(what: string, ask: (cursor: string | undefined, ctx: Context) => Promise<IssuePage>): Pages {
	const { load, stamp } = useContext(LoadedIssues);
	// `asked` counts the asks for more: one after a failure reads the same page again.
	const [wanted, setWanted] = useState({ what, pages: 1, asked: 0 });
	const pages = wanted.what === what ? wanted.pages : 1;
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
		// Read again: what left these pages is looked for no more. Another question's answers are left alone.
		const before = have.current?.base.startsWith(`${what}\n`)
			? have.current.issues.map((issue) => issue.id)
			: undefined;
		have.current = read;
		return { what, pages, read, before };
	};
	const { value, error } = useRead(what === "" ? "" : `${base}\n${pages}`, readOn, wanted.asked);
	useEffect(() => {
		if (value !== undefined) load(value.read.issues, value.before);
	}, [value, load]);
	const shown = value?.what === what ? value.read : undefined;
	return {
		issues: shown?.issues,
		total: shown?.total,
		further: shown?.next !== undefined,
		more: () => setWanted(({ asked }) => ({ what, pages: (shown?.pages ?? 0) + 1, asked: asked + 1 })),
		loading: what !== "" && error === undefined && (value?.what !== what || value.pages < pages),
		error,
	};
}
