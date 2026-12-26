// The one reader of each database, however many panes show it. A look costs one small command (the database's state) and
// the list is read again only when that changed, when a person asks (`fresh`), or after `FULL_MS`: a project may have bd commit
// later than it writes, and time alone makes a deferred issue ready. Looks at one database wait for each other, and one
// that waited takes what the look before it found. After a read, what completes it follows (`Source.complete`), a command
// at a time with a rest between, behind the looks; changes meanwhile make one more round of it, however many they are.
import { BACKGROUND_CONTEXT, type Context, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { Listed } from "./active.ts";
import type { Update } from "./complete.ts";
import { HISTORY_MAX, type Step, stepFrom } from "./delta.ts";

/** How long a list stands without a change bd reports. */
export const FULL_MS = 5 * 60_000;

/** The rest between two steps behind the looks, at least: writers get their turn. */
const REST_MS = 100;

/** What follows a read begins this long after it: a change is often followed by another, and by looks people wait for. */
const SETTLE_MS = 1_500;

/** The longest rest between two rounds. */
const LASTED_MS = 30_000;

/** What follows a look is given up this long after the last one: nobody shows it. */
const UNWATCHED_MS = 3 * 60_000;

/** A pane is told of what was read behind it no more often than this. */
const TOLD_MS = 2_000;

/** The databases, and the folders in them, remembered; past it the one used longest ago is forgotten. */
const REMEMBERED = 50;

/** What the reader reads with, for one folder on one machine. */
export type Source = {
	/** Where: a machine and a folder on it. */
	readonly machine: string;
	readonly folder: string;
	readonly database: (context: Context) => Promise<string | undefined>;
	/** Names the state of `database`; none where it can't be told, so the list is read again. */
	readonly state: (context: Context, database: string) => Promise<string | undefined>;
	/** Reads the issues; `had`: what the last read left, to read on from; none for the first. */
	readonly list: (context: Context, had?: Listed) => Promise<Listed>;
	/**
	 * The steps that complete what was last read, which `held` answers; `touched`: what looks read since they began. Looks
	 * wait for the step under way, so a step must not wait for the reader, and ends by itself: each bd command has a
	 * deadline.
	 */
	readonly complete?: (
		held: () => Listed,
		touched: ReadonlySet<string>,
		context: Context,
	) => AsyncGenerator<Update, void>;
	/** Told the version that what followed a look came to, to tell the panes. */
	readonly published?: (version: string) => void;
};

export type { Listed };

/** The issues in one state; `version` names it, another one after any change. */
export type Snapshot = Listed & {
	readonly version: string;
	/** How the states before led to this one, the oldest first. */
	readonly history: readonly Step[];
};

/** A look's answer: the snapshot, and the database's state then (`Source.state`). */
export type Look = { readonly snapshot: Snapshot; readonly database: string; readonly state: string | undefined };

/**
 * One database: its last snapshot, when it was read and looked at (the look's start), the last step in line, the looks
 * waiting, what follows a read and whether another round is owed, and who is told what it brings, by folder.
 */
type Entry = {
	snapshot: Snapshot | undefined;
	state: string | undefined;
	readAt: number;
	lookedAt: number;
	line: Promise<unknown>;
	waiting: number;
	following: Promise<void> | undefined;
	again: boolean;
	/** A look last found a change then: what follows rests after it. */
	changedAt: number;
	readonly touched: Set<string>;
	readonly sources: Map<string, Source>;
};

export class Reader {
	readonly #now: () => number;
	readonly #entries = new Map<string, Entry>();
	readonly #databases = new Map<string, { readonly database: string; readonly at: number }>();

	readonly #rest: (ms: number) => Promise<void>;

	constructor(
		now: () => number = Date.now,
		rest: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
	) {
		this.#now = now;
		this.#rest = rest;
	}

	/** Once what follows the reads so far is done. */
	async idle(): Promise<void> {
		for (;;) {
			const running = [...this.#entries.values()].flatMap((entry) => entry.following ?? []);
			if (running.length === 0) return;
			await Promise.all(running);
		}
	}

	/** The issues of the database `source`'s folder belongs to; none where it belongs to none. */
	async read(source: Source, fresh: boolean, context: Context): Promise<Look | undefined> {
		const asked = this.#now();
		const database = await this.databaseOf(source, fresh, context);
		if (database === undefined) return undefined;
		const entry = remember(this.#entries, `${source.machine}\n${database}`, () => ({
			snapshot: undefined,
			state: undefined,
			readAt: 0,
			lookedAt: 0,
			line: Promise.resolve(),
			waiting: 0,
			following: undefined,
			again: false,
			changedAt: 0,
			touched: new Set<string>(),
			sources: new Map(),
		}));
		entry.sources.set(`${source.machine}\n${source.folder}`, source);
		entry.waiting++;
		// The look before may have failed, or its caller left: the next one looks for itself.
		const look = entry.line.catch(() => {}).then(() => this.#look(entry, source, database, fresh, asked, context));
		entry.line = look;
		try {
			const snapshot = await look;
			return { snapshot, database, state: entry.state };
		} finally {
			entry.waiting--;
		}
	}

	async #look(
		entry: Entry,
		source: Source,
		database: string,
		fresh: boolean,
		asked: number,
		context: Context,
	): Promise<Snapshot> {
		context.abortSignal?.throwIfAborted();
		// Another caller's look began after this one was asked for.
		if (entry.snapshot !== undefined && (fresh ? entry.readAt : entry.lookedAt) > asked) return entry.snapshot;
		const started = this.#now();
		// Before the list: a write while the list is read then shows as a change at the next look.
		const state = await source.state(context, database);
		const stands = state !== undefined && state === entry.state && started - entry.readAt < FULL_MS;
		if (entry.snapshot === undefined || fresh || !stands) {
			const had = entry.snapshot;
			const listed = await source.list(context, had);
			const changed = commit(entry, listed);
			for (const id of changed) entry.touched.add(id);
			// Not for each of writes that go on, or what follows would never end.
			if (changed.length > 0 && started - entry.changedAt > 4 * SETTLE_MS) entry.changedAt = started;
			entry.state = state;
			entry.readAt = started;
			this.#follow(entry, source);
		} else if (!entry.snapshot.complete) this.#follow(entry, source);
		entry.lookedAt = started;
		// Read above where there was none.
		return entry.snapshot!;
	}

	/** Starts what completes the last read, or owes it another round. */
	#follow(entry: Entry, source: Source): void {
		if (source.complete === undefined) return;
		if (entry.following !== undefined) {
			entry.again = true;
			return;
		}
		const complete = source.complete;
		// One that fails is tried again after the next read.
		entry.following = this.#rounds(entry, complete)
			.catch(() => {})
			.finally(() => {
				entry.following = undefined;
			});
	}

	async #rounds(entry: Entry, complete: NonNullable<Source["complete"]>): Promise<void> {
		let told = this.#now();
		const tell = () => {
			told = this.#now();
			for (const source of entry.sources.values()) source.published?.(entry.snapshot!.version);
		};
		// Another round rests as long as the one before took, so steady writes leave bd to the writers half the time.
		let lasted = 0;
		do {
			await this.#rest(Math.max(SETTLE_MS, Math.min(lasted, LASTED_MS)));
			const began = this.#now();
			entry.again = false;
			entry.touched.clear();
			const steps = complete(() => entry.snapshot!, entry.touched, BACKGROUND_CONTEXT);
			let took = 0;
			const before = entry.snapshot?.version;
			for (;;) {
				const settling = entry.changedAt + SETTLE_MS - this.#now();
				await this.#rest(Math.max(REST_MS, took / 2, settling));
				while (entry.waiting > 0) await entry.line.catch(() => {});
				if (this.#now() - entry.lookedAt > UNWATCHED_MS) return;
				const started = this.#now();
				const step = entry.line.catch(() => {}).then(() => steps.next());
				entry.line = step;
				const { done, value } = await step;
				took = this.#now() - started;
				if (done) break;
				commit(entry, value(entry.snapshot!));
				if (this.#now() - told >= TOLD_MS) tell();
			}
			lasted = this.#now() - began;
			if (entry.snapshot?.version !== before) tell();
		} while (entry.again);
	}

	/** What was last read of `database` on `machine`, if anything. */
	lastOf(machine: string, database: string): Snapshot | undefined {
		return this.#entries.get(`${machine}\n${database}`)?.snapshot;
	}

	/** The database of `source`'s folder; "none" is never remembered, as one may be set up at any time. */
	async databaseOf(source: Source, fresh: boolean, context: Context): Promise<string | undefined> {
		const key = `${source.machine}\n${source.folder}`;
		const known = this.#databases.get(key);
		if (known !== undefined && !fresh && this.#now() - known.at < FULL_MS) return known.database;
		const database = await source.database(context);
		this.#databases.delete(key);
		if (database !== undefined) remember(this.#databases, key, () => ({ database, at: this.#now() }));
		return database;
	}
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What of a read a pane is sent. */
const shown = ({ issues, total, recentCut, attentionCut }: Listed) => [issues, total, recentCut, attentionCut];

/**
 * Takes `listed` as what `entry` holds: the same issues keep their version, so no page is sent them again. The ids that
 * differ from before.
 */
function commit(entry: Entry, listed: Listed): readonly string[] {
	const had = entry.snapshot;
	if (had !== undefined && same(shown(had), shown(listed))) {
		entry.snapshot = { ...had, ...listed };
		return [];
	}
	if (had === undefined) {
		entry.snapshot = { ...listed, version: uuidv7(), history: [] };
		return [];
	}
	const step = stepFrom(had.version, had.issues, listed.issues);
	entry.snapshot = { ...listed, version: uuidv7(), history: [...had.history, step].slice(-HISTORY_MAX) };
	return [...step.changed, ...step.removed];
}

/** `map`'s value for `key`, made where there is none, as the one used last; past `REMEMBERED` the first goes. */
function remember<T>(map: Map<string, T>, key: string, make: () => T): T {
	const value = map.get(key) ?? make();
	map.delete(key);
	map.set(key, value);
	const [oldest] = map.keys();
	if (map.size > REMEMBERED && oldest !== undefined) map.delete(oldest);
	return value;
}
