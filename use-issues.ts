// What the pane reads and when. The issues: as the pane opens, at each end of the agent's turn, on Refresh, after a change,
// as the pane comes into sight, when the change signal asked every `SIGNAL_MS` differs, and every `SEEN_MS` while it is there, or `UNSEEN_MS` while it isn't, for the count on its
// tab. A failed read keeps the last answer beside its error, and what is shown says how old it is once that matters.
import { BACKGROUND_CONTEXT, type Context, type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useAction } from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { type RefObject, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { Looker } from "./looker.ts";

/** How often a pane in sight asks whether anything changed. */
const SIGNAL_MS = 1_000;
const SEEN_MS = 15_000;
const UNSEEN_MS = 60_000;

/** A slow machine is looked at less: this many times as long as a look takes lies between two. */
const REST = 3;

/** What a read has: the last answer, when that was asked for, and the last read's error, each if there is one. */
export type Read<T> = { readonly value?: T; readonly at?: number; readonly error?: string };

/**
 * `load`'s answer, read again when `key` changes; after a failure also when `retry` does. A read under way ends before the
 * next begins, so changes that come faster than answers still get some.
 */
export function useRead<T>(key: string | number, load: (ctx: Context) => Promise<T>, retry = 0): Read<T> {
	const action = useAction();
	const [read, setRead] = useState<Read<T>>({});
	const answered = useRef<string | number>(undefined);
	const wanted = useRef(key);
	const busy = useRef(false);
	const life = useRef<AbortController>(undefined);
	const ask = useEffectEvent((signal: AbortSignal) => action.overlap((ctx) => load(withAbortSignal(signal, ctx))));
	const run = useEffectEvent(async (signal: AbortSignal) => {
		if (busy.current) return;
		busy.current = true;
		try {
			while (!signal.aborted && answered.current !== wanted.current) {
				const asked = wanted.current;
				const at = Date.now();
				const result = await ask(signal);
				if (signal.aborted) return;
				if (result.kind === "done") {
					answered.current = asked;
					setRead({ value: result.value, at });
				} else {
					setRead((last) => ({ ...last, error: result.error }));
					// Asked for something else meanwhile: that may do better.
					if (asked === wanted.current) return;
				}
			}
		} finally {
			busy.current = false;
		}
	});
	useEffect(() => {
		const controller = new AbortController();
		life.current = controller;
		busy.current = false;
		return () => controller.abort();
	}, []);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `key` and `retry` say when to read again.
	useEffect(() => {
		wanted.current = key;
		if (life.current !== undefined) void run(life.current.signal);
	}, [key, retry]);
	return read;
}

/** What the looks have: as a read, and since when one is under way. */
export type Looks<T> = Read<T> & {
	readonly since: number | undefined;
	/** Looks now, or right after the look under way. */
	readonly look: () => void;
	/** As `look`, but only while in sight: out of sight the next regular look, or coming back, will do. */
	readonly lookIfSeen: () => void;
	/** Looks after the look under way and a rest as long as it took, so steady writes don't keep bd busy. */
	readonly changed: () => void;
	/** As `look`, reading everything again. */
	readonly refresh: () => void;
};

const inSight = (pane: RefObject<HTMLElement | null>) =>
	document.visibilityState === "visible" && pane.current?.checkVisibility() === true;

/** Looks with `load` while the component lives, `pane` telling whether it is in sight (see the file's head). */
export function useLooks<T>(
	pane: RefObject<HTMLElement | null>,
	load: (fresh: boolean, ctx: Context) => Promise<T>,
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
				else looker.ask();
			},
			Math.max(0, wait),
		);
	});
	useEffect(() => {
		const controller = new AbortController();
		life.current = controller;
		looker.ask();
		const timer = setInterval(() => tick(), 1_000);
		return () => {
			clearInterval(timer);
			clearTimeout(owed.current);
			owed.current = undefined;
			controller.abort();
		};
	}, [looker]);
	useComesInSight(pane, () => {
		if (Date.now() - last.current.started > 2_000) looker.ask();
	});
	return useMemo(
		() => ({
			...read,
			since,
			look: () => looker.ask(),
			lookIfSeen: () => {
				if (inSight(pane)) looker.ask();
			},
			changed: () => {
				if (owed.current === undefined) rest();
			},
			refresh: () => looker.ask(true),
		}),
		[read, since, looker, pane],
	);
}

/**
 * Asks `signal` while `element` is in sight and calls `changed` when the answer differs from the last one, the first
 * included; answers the last. One question at a time; a failed one changes nothing, as the looks say what is wrong.
 */
export function useSignal(
	element: RefObject<HTMLElement | null>,
	signal: (ctx: Context) => Promise<{ readonly signal: string }>,
	changed: () => void,
	/** Whether there is anything to watch: without a database each question would start bd. */
	watching: boolean,
): string {
	const last = useRef("");
	const [seen, setSeen] = useState("");
	// Not an action: that renders the pane at the start and end of every call.
	const ask = useEffectEvent(async (life: AbortSignal) => {
		if (!watching || document.visibilityState !== "visible" || element.current?.checkVisibility() !== true) return;
		const answer = await signal(withAbortSignal(life, BACKGROUND_CONTEXT)).catch(() => undefined);
		if (life.aborted || answer === undefined || answer.signal === last.current) return;
		last.current = answer.signal;
		setSeen(answer.signal);
		changed();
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
	return seen;
}

/** Calls `came` when `element` comes into sight: its pane is shown again, or the page itself. */
export function useComesInSight(element: RefObject<HTMLElement | null>, came: () => void): void {
	const tell = useEffectEvent(came);
	useEffect(() => {
		const shown = () => {
			if (document.visibilityState === "visible" && element.current?.checkVisibility() === true) tell();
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
