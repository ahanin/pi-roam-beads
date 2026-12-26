// A hint that a database changed, read from its files without starting bd: every write grows bd's embedded store, and no
// read does. It catches what the last commit can't say, a write bd commits later.
import { createHash } from "node:crypto";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";

/**
 * The names of the files that hold data: the journal and tables. The others (the index, temporary manifests) come and go
 * while bd only reads.
 */
const DATA = /^[0-9a-v]{32}(\.darc)?$/;

/**
 * The sizes of the store's files in `database`; `""` where there are none to read (a database a server keeps), so only
 * the regular looks see changes there.
 */
export async function signalOf(env: ExecutionEnv, database: string, context: Context): Promise<string> {
	const stores = await env.listDir(database, context);
	if (!stores.ok) return "";
	let failed = false;
	const sizes = await Promise.all(
		stores.value
			.filter((store) => store.kind === "directory")
			.map(async (store) => {
				const files = await env.listDir(`${store.path}/.dolt/noms`, context);
				if (!files.ok) {
					failed = true;
					return [];
				}
				return files.value
					.filter((file) => file.kind === "file" && DATA.test(file.name))
					.map((file) => `${store.name}/${file.name}:${file.size}`);
			}),
	);
	// Part of the store would look like a change.
	if (failed) return "";
	// Hashed: as short for any number of files, and none left out.
	return createHash("sha256").update(sizes.flat().sort().join(" ")).digest("hex");
}

/** How long a signal stands for every pane that asks. */
const STANDS_MS = 500;

/**
 * How long bd's commit stands for every pane while the files do: past half of 20 s, so it is asked twice in that time at
 * most, and short of the 15 s between a pane's looks, so one pane asks at each of them.
 */
const COMMIT_STANDS_MS = 12_000;

/** The databases whose signal is remembered. */
const REMEMBERED = 50;

/** The signals, read once for all who ask at about the same time. */
export class Signals {
	readonly #asked = new Map<string, { readonly at: number; readonly signal: Promise<string> }>();

	readonly #commits = new Map<string, { readonly at: number; readonly signal: string; readonly commit: string }>();

	/**
	 * What the reader compares: bd's commit beside the files' signal, read now. The commit is asked only when the signal
	 * changed, or after a while, as a signal may miss a write; none where `commit` can't tell.
	 */
	async state(
		env: ExecutionEnv,
		machine: string,
		database: string,
		commit: () => Promise<string | undefined>,
		context: Context,
	): Promise<string | undefined> {
		const key = `${machine}\n${database}`;
		const at = Date.now();
		// Before the commit: a write between the two shows as another signal at the next look.
		const signal = await signalOf(env, database, context).catch(() => "");
		const known = this.#commits.get(key);
		// Without a signal nothing says the files stand.
		if (signal !== "" && known?.signal === signal && at - known.at < COMMIT_STANDS_MS)
			return `${known.commit} ${signal}`;
		const read = await commit();
		this.#commits.delete(key);
		if (read === undefined) return undefined;
		this.#commits.set(key, { at, signal, commit: read });
		const [oldest] = this.#commits.keys();
		if (this.#commits.size > REMEMBERED && oldest !== undefined) this.#commits.delete(oldest);
		return `${read} ${signal}`;
	}

	of(env: ExecutionEnv, machine: string, database: string): Promise<string> {
		const key = `${machine}\n${database}`;
		const known = this.#asked.get(key);
		if (known !== undefined && Date.now() - known.at < STANDS_MS) return known.signal;
		// Shared, so no caller's leaving ends it. One that fails says nothing and is not kept.
		const signal = signalOf(env, database, BACKGROUND_CONTEXT)
			.catch(() => "")
			.then((read) => {
				if (read === "" && this.#asked.get(key)?.signal === signal) this.#asked.delete(key);
				return read;
			});
		this.#asked.delete(key);
		this.#asked.set(key, { at: Date.now(), signal });
		const [oldest] = this.#asked.keys();
		if (this.#asked.size > REMEMBERED && oldest !== undefined) this.#asked.delete(oldest);
		return signal;
	}
}
