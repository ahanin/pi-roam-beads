// What the pane reads and when: the issues as the pane opens, at each end of the agent's turn, on Refresh, and every
// `POLL_MS` while it is in sight (bd changes from terminals and other sessions tell nobody). The server answers a look
// that finds no change with `same`. A failed read keeps the last answer beside its error.
import { type Context, type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useAction } from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";

const POLL_MS = 15_000;

/** What `useRead` has: the last answer and the last read's error, each if there is one. */
export type Read<T> = { readonly value?: T; readonly error?: string };

/** `load`'s answer, read again when `key` changes; after a failure also when `retry` does. */
export function useRead<T>(key: string | number, load: (ctx: Context) => Promise<T>, retry = 0): Read<T> {
	const action = useAction();
	const [read, setRead] = useState<Read<T>>({});
	const answered = useRef<string | number>(undefined);
	const ask = useEffectEvent((signal: AbortSignal) => action.overlap((ctx) => load(withAbortSignal(signal, ctx))));
	// biome-ignore lint/correctness/useExhaustiveDependencies: `key` and `retry` say when to read again.
	useEffect(() => {
		if (answered.current === key) return;
		const aborted = new AbortController();
		void ask(aborted.signal).then((result) => {
			if (aborted.signal.aborted) return;
			if (result.kind === "done") {
				answered.current = key;
				setRead({ value: result.value });
			} else if (result.kind === "failed") setRead((last) => ({ ...last, error: result.error }));
		});
		return () => aborted.abort();
	}, [key, retry]);
	return read;
}

/** Calls `refresh` every `POLL_MS` while `ref`'s element is in sight. */
export function usePoll(ref: RefObject<HTMLElement | null>, refresh: () => void): void {
	const tick = useEffectEvent(() => {
		if (document.visibilityState === "visible" && ref.current?.checkVisibility() === true) refresh();
	});
	useEffect(() => {
		const timer = setInterval(() => tick(), POLL_MS);
		return () => clearInterval(timer);
	}, []);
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
