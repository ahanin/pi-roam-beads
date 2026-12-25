// One look at a time. A look under way is never given up for the next one: on a slow machine that would be the end of all
// of them. Who asks meanwhile gets one more look after it, which reads everything again if anybody asked for that; the
// clock alone doesn't queue one.

export class Looker {
	readonly #look: (fresh: boolean) => Promise<void>;
	#busy = false;
	#next: "look" | "fresh" | undefined;

	constructor(look: (fresh: boolean) => Promise<void>) {
		this.#look = look;
	}

	/** Somebody wants to know: now, or right after the look under way. */
	ask(fresh = false): void {
		if (this.#busy) this.#next = fresh || this.#next === "fresh" ? "fresh" : "look";
		else void this.#run(fresh);
	}

	/** Time passed: a look, unless one is under way. */
	tick(): void {
		if (!this.#busy) void this.#run(false);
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
