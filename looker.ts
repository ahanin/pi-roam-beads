// One look at a time. A look under way is never given up for the next one: on a slow machine that would be the end of all
// of them. Who asks meanwhile gets one more look after it, which reads everything again if anybody asked for that; the
// clock alone doesn't queue one.

export class Looker {
	readonly #look: (fresh: boolean) => Promise<void>;
	#busy = false;
	#running: Promise<void> = Promise.resolve();
	#next: "look" | "fresh" | undefined;

	constructor(look: (fresh: boolean) => Promise<void>) {
		this.#look = look;
	}

	/** Somebody wants to know: now, or right after the look under way. Ends with the last look. */
	ask(fresh = false): Promise<void> {
		if (this.#busy) this.#next = fresh || this.#next === "fresh" ? "fresh" : "look";
		else this.#running = this.#run(fresh);
		return this.#running;
	}

	/** Time passed: a look, unless one is under way. */
	tick(): void {
		if (!this.#busy) this.#running = this.#run(false);
	}

	async #run(fresh: boolean): Promise<void> {
		this.#busy = true;
		let wanted: "look" | "fresh" | undefined = fresh ? "fresh" : "look";
		while (wanted !== undefined) {
			this.#next = undefined;
			await this.#look(wanted === "fresh");
			wanted = this.#next;
		}
		this.#busy = false;
	}
}

/**
 * The reads of a pane that follow changes, whatever they read: one after another, each followed by a rest as long as it
 * took, so steady writes don't keep bd busy. A look goes `first`: it waits for none of them, and they wait for it.
 */
export class Turns {
	#line: Promise<void> = Promise.resolve();
	#look: Promise<void> = Promise.resolve();

	take(read: () => Promise<void>): void {
		this.#line = this.#line.then(async () => {
			await this.#look;
			await rested(read);
		});
	}

	first(look: () => Promise<void>): void {
		this.#look = rested(look);
	}
}

/** Ends as long after `read` as that took, whatever became of it. */
async function rested(read: () => Promise<void>): Promise<void> {
	const started = Date.now();
	await read().catch(() => {});
	await new Promise((resolve) => setTimeout(resolve, Date.now() - started));
}
