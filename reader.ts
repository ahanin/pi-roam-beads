// The one reader of each database, however many panes show it. A look costs one small command (the database's state) and
// the list is read again only when that changed, when a person asks (`fresh`), or after `FULL_MS`: a project may have bd commit
// later than it writes, and time alone makes a deferred issue ready. Looks at one database wait for each other, and one
// that waited takes what the look before it found. A change also has the database read whole (`Source.complete`), once the
// changes settle, behind the looks.
import { BACKGROUND_CONTEXT, type Context, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { Listed } from "./active.ts";
import { HISTORY_MAX, type Step, stepFrom } from "./delta.ts";

/** How long a list stands without a change bd reports. */
export const FULL_MS = 5 * 60_000;

/** How long no change is seen before the database is read whole. */
const SETTLE_MS = 3_000;

/** The read behind the looks is given up this long after the last one: nobody shows it. */
const UNWATCHED_MS = 3 * 60_000;

/** A read behind the looks that a change overtook. */
const OVERTAKEN = Symbol("overtaken");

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
	 * Reads the database whole, from what is `held`. `between` is waited for before each command: looks go first, and it
	 * throws where a change made what is read old.
	 */
	readonly complete?: (held: Listed, between: () => Promise<void>, context: Context) => Promise<Listed>;
	/** Told the version that the read behind the looks came to, to tell the panes. */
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
 * One database: its last snapshot, when it was read and looked at (the look's start), the last look in line, the looks
 * waiting, how many changes were seen, the read behind the looks and whether another is owed, and who is told of it, by
 * folder.
 */
type Entry = {
	snapshot: Snapshot | undefined;
	state: string | undefined;
	readAt: number;
	lookedAt: number;
	line: Promise<unknown>;
	waiting: number;
	changes: number;
	following: Promise<void> | undefined;
	again: boolean;
	failed: boolean;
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

	/** Once the reads behind the looks so far are done. */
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
			changes: 0,
			following: undefined,
			again: false,
			failed: false,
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
			// Only a change has the database read whole: never the same state again.
			const another = had === undefined || fresh || changed || (state !== undefined && state !== entry.state);
			entry.state = state;
			entry.readAt = started;
			if (another) {
				entry.changes++;
				this.#follow(entry, source);
			}
		}
		// A read behind the looks that failed is tried again.
		if (entry.failed) this.#follow(entry, source);
		entry.lookedAt = started;
		// Read above where there was none.
		return entry.snapshot!;
	}

	/** Starts the read behind the looks, or owes another. */
	#follow(entry: Entry, source: Source): void {
		entry.failed = false;
		if (source.complete === undefined) return;
		if (entry.following !== undefined) {
			entry.again = true;
			return;
		}
		entry.following = this.#behind(entry, source.complete)
			.catch(() => {
				entry.failed = true;
			})
			.finally(() => {
				entry.following = undefined;
			});
	}

	async #behind(entry: Entry, complete: NonNullable<Source["complete"]>): Promise<void> {
		do {
			// Once the changes settle.
			for (let seen = -1; seen !== entry.changes; ) {
				seen = entry.changes;
				await this.#rest(SETTLE_MS);
			}
			entry.again = false;
			if (this.#now() - entry.lookedAt > UNWATCHED_MS) return;
			const began = entry.changes;
			const between = async () => {
				while (entry.waiting > 0) await entry.line.catch(() => {});
				// A first read whole is finished anyway, or writes without end would keep it from ever being.
				if (entry.snapshot!.complete && entry.changes !== began) throw OVERTAKEN;
			};
			try {
				const listed = await complete(entry.snapshot!, between, BACKGROUND_CONTEXT);
				await between();
				if (commit(entry, listed))
					for (const source of entry.sources.values()) source.published?.(entry.snapshot!.version);
			} catch (error) {
				if (error !== OVERTAKEN) throw error;
				entry.again = true;
			}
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
 * Takes `listed` as what `entry` holds: the same issues keep their version, so no page is sent them again. Whether what a
 * pane is sent differs from before.
 */
function commit(entry: Entry, listed: Listed): boolean {
	const had = entry.snapshot;
	if (had !== undefined && same(shown(had), shown(listed))) {
		entry.snapshot = { ...had, ...listed };
		return false;
	}
	const history =
		had === undefined ? [] : [...had.history, stepFrom(had.version, had.issues, listed.issues)].slice(-HISTORY_MAX);
	entry.snapshot = { ...listed, version: uuidv7(), history };
	return had !== undefined;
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
