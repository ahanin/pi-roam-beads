// The one reader of each database, however many panes show it. A look costs one small command (the database's state) and
// the list is read again only when that changed, when a person asks (`fresh`), or after `FULL_MS`: a project may have bd commit
// later than it writes, and time alone makes a deferred issue ready. Looks at one database wait for each other, and one
// that waited takes what the look before it found.
import { type Context, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { Listed } from "./active.ts";
import { HISTORY_MAX, type Step, stepFrom } from "./delta.ts";

/** How long a list stands without a change bd reports. */
export const FULL_MS = 5 * 60_000;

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
	/** Reads the issues; `had`: what the last read left, to read on from; none to read everything. */
	readonly list: (context: Context, had?: Listed) => Promise<Listed>;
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

/** One database: its last snapshot, when it was read, read in full and looked at (the look's start), and the last look in line. */
type Entry = {
	snapshot: Snapshot | undefined;
	state: string | undefined;
	readAt: number;
	fullAt: number;
	lookedAt: number;
	line: Promise<unknown>;
};

export class Reader {
	readonly #now: () => number;
	readonly #entries = new Map<string, Entry>();
	readonly #databases = new Map<string, { readonly database: string; readonly at: number }>();

	constructor(now: () => number = Date.now) {
		this.#now = now;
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
			fullAt: 0,
			lookedAt: 0,
			line: Promise.resolve(),
		}));
		// The look before may have failed, or its caller left: the next one looks for itself.
		const look = entry.line.catch(() => {}).then(() => this.#look(entry, source, database, fresh, asked, context));
		entry.line = look;
		const snapshot = await look;
		return { snapshot, database, state: entry.state };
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
			// Now and then everything, whatever changed: what a read on from the last one can't tell.
			const full = had === undefined || fresh || started - entry.fullAt >= FULL_MS;
			const listed = await source.list(context, full ? undefined : had);
			// The same issues keep their version, so no page is sent them again.
			if (had === undefined || !same(had.issues, listed.issues)) {
				const history =
					had === undefined
						? []
						: [...had.history, stepFrom(had.version, had.issues, listed.issues)].slice(-HISTORY_MAX);
				entry.snapshot = { ...listed, version: uuidv7(), history };
			} else entry.snapshot = { ...had, ...listed };
			entry.state = state;
			entry.readAt = started;
			if (full) entry.fullAt = started;
		}
		entry.lookedAt = started;
		// Read above where there was none.
		return entry.snapshot!;
	}

	/** What was last read of `database` on `machine`, if anything. */
	lastOf(machine: string, database: string): Snapshot | undefined {
		return this.#entries.get(`${machine}\n${database}`)?.snapshot;
	}

	/** The state `database` on `machine` was in at the last look, if that is known. */
	stateOf(machine: string, database: string): string | undefined {
		return this.#entries.get(`${machine}\n${database}`)?.state;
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

const same = (a: readonly unknown[], b: readonly unknown[]) => JSON.stringify(a) === JSON.stringify(b);

/** `map`'s value for `key`, made where there is none, as the one used last; past `REMEMBERED` the first goes. */
function remember<T>(map: Map<string, T>, key: string, make: () => T): T {
	const value = map.get(key) ?? make();
	map.delete(key);
	map.set(key, value);
	const [oldest] = map.keys();
	if (map.size > REMEMBERED && oldest !== undefined) map.delete(oldest);
	return value;
}
