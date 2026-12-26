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

/** The databases whose signal is remembered. */
const REMEMBERED = 50;

/** The signals, read once for all who ask at about the same time. */
export class Signals {
	readonly #asked = new Map<string, { readonly at: number; readonly signal: Promise<string> }>();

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
