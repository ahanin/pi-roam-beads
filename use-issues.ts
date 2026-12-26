// What the pane reads and when. The issues: as the pane opens, at each end of the agent's turn, on Refresh, after a change,
// as the pane comes into sight, when the change signal asked every `SIGNAL_MS` differs, and every `SEEN_MS` while it is
// there, or `UNSEEN_MS` while it isn't, for the count on its tab. The rest follows these looks (`Again`). A failed read
// keeps the last answer beside its error, and what is shown says how old it is once that matters.
import { BACKGROUND_CONTEXT, type Context, type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useAction } from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { type RefObject, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { Looker, type Turns } from "./looker.ts";

/** How often a pane in sight asks whether anything changed. */
const SIGNAL_MS = 1_000;
const SEEN_MS = 15_000;
const UNSEEN_MS = 60_000;

/** A slow machine is looked at less: this many times as long as a look takes lies between two. */
const REST = 3;

/** What a read has: the last answer, when and at which stamp it was asked for, and the last read's error, if any. */
export type Read<T> = { readonly value?: T; readonly at?: number; readonly stamp?: string; readonly error?: string };

/** When what was read on demand is read again. */
export type Again = {
	/** Another one after a look that may have found a change: what was read before is old. */
	readonly stamp: string;
	/** Another one with each look: what failed is asked for again. */
	readonly retry: number;
	readonly turns: Turns;
	/** Where the answer shows: nothing old is read again while that is out of sight. */
	readonly place: RefObject<HTMLElement | null>;
};

const NOWHERE: RefObject<null> = { current: null };

/** Whether `element` can be seen: the page shows, and its pane in it. */
const inSight = (element: RefObject<HTMLElement | null>) =>
	document.visibilityState === "visible" && element.current?.checkVisibility() === true;

/**
 * `load`'s answer, read at once when `key` changes, one read at a time. With `again` it is read again, in turn, once it is
 * old or failed (see `Again`); without, only after a failure, when `retry` changes.
 */
export function useRead<T>(
	key: string | number,
	load: (ctx: Context) => Promise<T>,
	retry = 0,
	again?: Again,
): Read<T> {
	const action = useAction();
	const [read, setRead] = useState<Read<T>>({});
	const stamp = again?.stamp ?? "";
	const wanted = useRef({ key, stamp });
	const tried = useRef<typeof wanted.current>(undefined);
	const answered = useRef<typeof wanted.current>(undefined);
	const busy = useRef(false);
	const queued = useRef(false);
	const life = useRef<AbortController>(undefined);
	const isWanted = (asked: typeof answered.current) =>
		asked?.key === wanted.current.key && asked.stamp === wanted.current.stamp;
	const ask = useEffectEvent((signal: AbortSignal) => action.overlap((ctx) => load(withAbortSignal(signal, ctx))));
	const run = useEffectEvent(async (signal: AbortSignal) => {
		if (busy.current) return;
		busy.current = true;
		const asked = wanted.current;
		tried.current = asked;
		const at = Date.now();
		const result = await ask(signal);
		if (signal.aborted) return;
		busy.current = false;
		if (result.kind === "done") {
			answered.current = asked;
			setRead({ value: result.value, at, stamp: asked.stamp });
		} else setRead((last) => ({ ...last, error: result.error }));
		// Asked for something else meanwhile: after a failure that may do better.
		if (!isWanted(asked)) next(signal);
	});
	const next = useEffectEvent((signal: AbortSignal) => {
		if (isWanted(answered.current)) return;
		if (again === undefined || tried.current?.key !== wanted.current.key) {
			void run(signal);
			return;
		}
		if (queued.current) return;
		queued.current = true;
		again.turns.take(async () => {
			if (signal.aborted) return;
			queued.current = false;
			if (!isWanted(answered.current) && inSight(again.place)) await run(signal);
		});
	});
	useEffect(() => {
		const controller = new AbortController();
		life.current = controller;
		busy.current = false;
		queued.current = false;
		return () => controller.abort();
	}, []);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `retry` says when to read again.
	useEffect(() => {
		wanted.current = { key, stamp };
		if (life.current !== undefined) next(life.current.signal);
	}, [key, stamp, retry]);
	useComesInSight(again?.place ?? NOWHERE, () => {
		if (life.current !== undefined) next(life.current.signal);
	});
	return read;
}

/** What the looks have: as a read, and since when one is under way. */
export type Looks<T> = Read<T> & {
	readonly since: number | undefined;
	/** Looks now, or right after the look under way. */
	readonly look: () => void;
	/** Looks after the look under way and a rest as long as it took, before the reads that wait their turn. */
	readonly changed: () => void;
	/** As `look`, reading everything again. */
	readonly refresh: () => void;
};

/** Looks with `load` while the component lives, `pane` telling whether it is in sight (see the file's head). */
export function useLooks<T>(
	pane: RefObject<HTMLElement | null>,
	load: (fresh: boolean, ctx: Context) => Promise<T>,
	turns: Turns,
): Looks<T> {
	const action = useAction();
	const [read, setRead] = useState<Read<T>>({});
	const [since, setSince] = useState<number>();
	const last = useRef({ started: 0, took: 0 });
	const looking = useRef(false);
	const owed = useRef<ReturnType<typeof setTimeout>>(undefined);
	const life = useRef<AbortController>(undefined);
	const once = useEffectEvent(async (fresh: boolean) => {
		const signal = life.current?.signal;
		if (signal === undefined || signal.aborted) return;
		const started = Date.now();
		setSince(started);
		looking.current = true;
		const result = await action.overlap((ctx) => load(fresh, withAbortSignal(signal, ctx)));
		last.current = { started, took: Date.now() - started };
		looking.current = false;
		if (signal.aborted) return;
		setSince(undefined);
		if (result.kind === "done") setRead({ value: result.value, at: started });
		else setRead((before) => ({ ...before, error: result.error }));
	});
	const [looker] = useState(() => new Looker((fresh) => once(fresh)));
	const tick = useEffectEvent(() => {
		const { started, took } = last.current;
		const pause = Math.max(inSight(pane) ? SEEN_MS : UNSEEN_MS, REST * took);
		if (Date.now() - started - took >= pause) looker.tick();
	});
	const rest = useEffectEvent(() => {
		const { started, took } = last.current;
		const wait = looking.current ? SIGNAL_MS : started + 2 * took - Date.now();
		owed.current = setTimeout(
			() => {
				owed.current = undefined;
				if (looking.current) rest();
				// Not in the line of what follows looks: that would hold back the change people wait for.
				else turns.first(() => looker.ask());
			},
			Math.max(0, wait),
		);
	});
	useEffect(() => {
		const controller = new AbortController();
		life.current = controller;
		void looker.ask();
		const timer = setInterval(() => tick(), 1_000);
		return () => {
			clearInterval(timer);
			clearTimeout(owed.current);
			owed.current = undefined;
			controller.abort();
		};
	}, [looker]);
	useComesInSight(pane, () => {
		if (Date.now() - last.current.started > 2_000) void looker.ask();
	});
	return useMemo(
		() => ({
			...read,
			since,
			look: () => void looker.ask(),
			changed: () => {
				if (owed.current === undefined) rest();
			},
			refresh: () => void looker.ask(true),
		}),
		[read, since, looker],
	);
}

/**
 * Asks `signal` while `element` is in sight and calls `changed` with the answer when it differs from the last one, the
 * first included. One question at a time; a failed one changes nothing, as the looks say what is wrong.
 */
export function useSignal(
	element: RefObject<HTMLElement | null>,
	signal: (ctx: Context) => Promise<{ readonly signal: string }>,
	changed: (signal: string) => void,
	/** Whether there is anything to watch: without a database each question would start bd. */
	watching: boolean,
): void {
	const last = useRef("");
	// Not an action: that renders the pane at the start and end of every call.
	const ask = useEffectEvent(async (life: AbortSignal) => {
		if (!watching || !inSight(element)) return;
		const answer = await signal(withAbortSignal(life, BACKGROUND_CONTEXT)).catch(() => undefined);
		if (life.aborted || answer === undefined || answer.signal === last.current) return;
		last.current = answer.signal;
		changed(answer.signal);
	});
	useEffect(() => {
		const controller = new AbortController();
		let timer: ReturnType<typeof setTimeout>;
		// The next question only after this one's answer: a slow machine is asked less.
		const next = () => {
			timer = setTimeout(() => void ask(controller.signal).finally(next), SIGNAL_MS);
		};
		next();
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	}, []);
}

/** Calls `came` when `element` comes into sight: its pane is shown again, or the page itself. */
export function useComesInSight(element: RefObject<HTMLElement | null>, came: () => void): void {
	const tell = useEffectEvent(came);
	useEffect(() => {
		const shown = () => {
			if (inSight(element)) tell();
		};
		document.addEventListener("visibilitychange", shown);
		const observer = new IntersectionObserver((entries) => {
			if (entries.some((entry) => entry.isIntersecting)) shown();
		});
		if (element.current !== null) observer.observe(element.current);
		return () => {
			document.removeEventListener("visibilitychange", shown);
			observer.disconnect();
		};
	}, [element]);
}

const CONVERSATIONS = ["conversations"] as const;

/** Calls `ended` at each end of a turn of `conversation`. */
export function useTurnEnd(session: SessionId, conversation: ConversationKey, ended: () => void): void {
	const agent = useSessionAgent(session, CONVERSATIONS);
	const rows = agent.kind === "ready" ? agent.held.data.conversations.rows : undefined;
	const busy = rows?.find((row) => row.conversation === conversation)?.run.kind === "busy";
	const was = useRef(busy);
	const tell = useEffectEvent(ended);
	useEffect(() => {
		if (was.current && !busy) tell();
		was.current = busy;
	}, [busy]);
}

/** The time, anew every `every` milliseconds. */
export function useNow(every: number): number {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), every);
		return () => clearInterval(timer);
	}, [every]);
	return now;
}
