// What the server knows of each project beyond its issues, live for every page that shows it: a setup or a sync under way
// and its step, what the last one came to, and how things stand with the remote, with the time it last answered. Work here
// belongs to the server: a page that goes away stops nothing and loses nothing. In memory: a restart forgets it.
import {
	BACKGROUND_CONTEXT,
	type Context,
	type EpochMs,
	isChordError,
	type MessageData,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import type { Live, Running, Step, Synced } from "./contract.ts";
import { messages } from "./messages.ts";

/** A folder on a machine; every folder of one database stands for the same project. */
export type Place = { readonly machine: string; readonly folder: string };

export const NOTHING_KNOWN: Live = {
	running: null,
	outcome: null,
	remote: null,
	version: "",
	unfinished: false,
};

const keyOf = ({ machine, folder }: Place) => `${machine}\n${folder}`;

const now = () => Date.now() as EpochMs;

export class Projects {
	readonly #states = new Map<string, Live>();
	/** The database of each folder seen; a folder without one stands for itself. */
	readonly #databases = new Map<string, string>();
	readonly #watchers = new Map<string, Set<(state: Live) => void>>();

	#projectOf(place: Place): string {
		const key = keyOf(place);
		return this.#databases.get(key) ?? key;
	}

	of(place: Place): Live {
		return this.#states.get(this.#projectOf(place)) ?? NOTHING_KNOWN;
	}

	/** `place` belongs to `database`: what was known of the folder alone, a setup under way there, goes along. */
	belongs(place: Place, database: string): void {
		const key = keyOf(place);
		const project = `${place.machine}\n${database}`;
		if (this.#databases.get(key) === project) return;
		const alone = this.#states.get(this.#projectOf(place));
		this.#databases.set(key, project);
		if (!this.#states.has(project) && alone !== undefined) this.#states.set(project, alone);
		this.#states.delete(key);
		this.#tell(project);
	}

	/** Changes what is known of `place`'s project, told to its watchers where it differs. */
	update(place: Place, part: Partial<Live>): void {
		const project = this.#projectOf(place);
		const before = this.#states.get(project) ?? NOTHING_KNOWN;
		const after = { ...before, ...part };
		if (JSON.stringify(after) === JSON.stringify(before)) return;
		this.#states.set(project, after);
		this.#tell(project);
	}

	/** Calls `watcher` with each new state of `place`'s project until the answer is called. */
	watch(place: Place, watcher: (state: Live) => void): () => void {
		const key = keyOf(place);
		const watchers = this.#watchers.get(key) ?? new Set();
		this.#watchers.set(key, watchers.add(watcher));
		return () => {
			watchers.delete(watcher);
			if (watchers.size === 0) this.#watchers.delete(key);
		};
	}

	#tell(project: string): void {
		const state = this.#states.get(project) ?? NOTHING_KNOWN;
		for (const [key, watchers] of this.#watchers)
			if ((this.#databases.get(key) ?? key) === project) for (const watcher of watchers) watcher(state);
	}

	/**
	 * Runs `work` for `place`'s project, one at a time there, to its end whatever becomes of the caller, who gets its answer
	 * while `context` lives. `outcomeOf`: what of it stays for people to see.
	 */
	async work<T>(
		place: Place,
		{ what, by }: Pick<Running, "what" | "by">,
		work: (context: Context, step: (step: Step) => void) => Promise<T>,
		outcomeOf: (value: T) => Synced | null,
		context: Context,
	): Promise<T> {
		const running = this.of(place).running;
		if (running !== null) throw new Busy(running);
		const since = now();
		const step = (next: Step) => this.update(place, { running: { what, by, since, step: next } });
		step(what === "setUp" ? "setUp" : "ask");
		this.update(place, { outcome: null });
		const done = work(BACKGROUND_CONTEXT, step).then(
			(value) => {
				const synced = outcomeOf(value);
				const outcome = synced === null ? null : { id: uuidv7(), what, by, at: now(), synced, failed: null };
				this.update(place, { running: null, outcome });
				return value;
			},
			(error: unknown) => {
				const outcome = { id: uuidv7(), what, by, at: now(), synced: null, failed: wordsFor(error) };
				this.update(place, { running: null, outcome });
				throw error;
			},
		);
		// Its caller may be gone by the time it fails.
		done.catch(() => {});
		return unlessLeft(done, context);
	}
}

/** Another setup or sync is under way. */
export class Busy extends Error {
	readonly running: Running;

	constructor(running: Running) {
		super("beads: busy");
		this.running = running;
	}
}

/** `done`, or a refusal once `context` is over: the caller left, the work goes on. */
function unlessLeft<T>(done: Promise<T>, context: Context): Promise<T> {
	const signal = context.abortSignal;
	if (signal === undefined) return done;
	return new Promise((resolve, reject) => {
		const left = () => reject(signal.reason);
		if (signal.aborted) return left();
		signal.addEventListener("abort", left, { once: true });
		done.then(resolve, reject).finally(() => signal.removeEventListener("abort", left));
	});
}

/** A failure in words a page shows in its reader's language. */
function wordsFor(error: unknown): MessageData {
	const data: unknown = isChordError(error) ? error.details : undefined;
	if (typeof data === "object" && data !== null && "message" in data && data.message != null)
		return data.message as MessageData;
	return messages.message("failed", error instanceof Error ? error.message : String(error));
}
