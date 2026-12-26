// Whether the host was the capture's alone: Linux's own CPU counters, before and during it. Everything that isn't this
// process or below it competes. The check the baseline was taken with (`evidence/quiet.py`), its limits unchanged.
import { readdirSync, readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

/** The most of the host's CPU that may be busy before a capture, and with other work on average during it. */
const MEAN_MAX = 0.15;
/** The most that other work may take of any 30 seconds. */
const PEAK_MAX = 0.25;
const EVERY_MS = 5_000;
/** The looks that 30 seconds hold. */
const WINDOW = 6;
const PREFLIGHT_MS = 10_000;
const PREFLIGHT_LOOKS = 3;
const GIVES_UP_MS = 60 * 60_000;

/** Clock ticks since the capture began: the host's, those of them it was busy, and those the capture itself took. */
export type Ticks = readonly [total: number, busy: number, work: number];

const sum = (values: readonly string[]) => values.reduce((all, each) => all + Number(each), 0);

function host() {
	const values = readFileSync("/proc/stat", "utf8").split("\n", 1)[0]!.trim().split(/\s+/).slice(1, 9);
	const total = sum(values);
	return { total, busy: total - Number(values[3]) };
}

/** What `pid`, its children that ended and those that run have used. */
function used(pid: number | string): number {
	try {
		const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
		const own = sum(
			stat
				.slice(stat.lastIndexOf(")") + 1)
				.trim()
				.split(/\s+/)
				.slice(11, 15),
		);
		const children = readdirSync(`/proc/${pid}/task`).flatMap((task) => {
			try {
				return readFileSync(`/proc/${pid}/task/${task}/children`, "utf8").trim().split(/\s+/).filter(Boolean);
			} catch {
				return [];
			}
		});
		return children.reduce((all, child) => all + used(child), own);
	} catch {
		// It ended meanwhile.
		return 0;
	}
}

/** Waits until the host has been quiet for 30 seconds; fails after an hour without. */
export async function preflight() {
	const start = performance.now();
	let before = host();
	for (let quiet = 0; quiet < PREFLIGHT_LOOKS; ) {
		if (performance.now() - start > GIVES_UP_MS) throw Error("No quiet window within one hour");
		await sleep(PREFLIGHT_MS);
		const now = host();
		const busy = (now.busy - before.busy) / (now.total - before.total);
		before = now;
		quiet = busy <= MEAN_MAX ? quiet + 1 : 0;
		console.error(`Preflight: ${percent(busy)} busy (limit ${percent(MEAN_MAX)}), quiet ${quiet}/${PREFLIGHT_LOOKS}`);
	}
}

/** Watches the host from now on; the answer ends it and says what it saw. */
export function watch(): () => Ticks[] {
	const from = host();
	const had = used(process.pid);
	const seen: Ticks[] = [];
	const look = () => {
		const { total, busy } = host();
		seen.push([total - from.total, busy - from.busy, used(process.pid) - had]);
	};
	const timer = setInterval(look, EVERY_MS);
	return () => {
		clearInterval(timer);
		look();
		return seen;
	};
}

const other = (a: Ticks, b: Ticks) => Math.max(0, (b[1] - a[1] - (b[2] - a[2])) / (b[0] - a[0]));

/** What share of the host other work took: on average, and at most in 30 seconds. None where it was watched for less. */
export function competing(seen: readonly Ticks[]): { readonly mean: number; readonly peak: number } | undefined {
	if (seen.length <= WINDOW) return undefined;
	const none: Ticks = [0, 0, 0];
	// The capture's ticks can go down as a browser's processes end. Nothing is credited to it then, and never more than the
	// host was busy.
	const credited: Ticks[] = [none];
	for (const [i, now] of seen.entries()) {
		const before = seen[i - 1] ?? none;
		const credit = Math.max(0, Math.min(now[2] - before[2], now[1] - before[1]));
		credited.push([now[0], now[1], credited[i]![2] + credit]);
	}
	const mean = Math.max(other(none, seen.at(-1)!), other(none, credited.at(-1)!));
	const peak = Math.max(...credited.slice(WINDOW).map((now, i) => other(credited[i]!, now)));
	return { mean, peak };
}

const percent = (share: number) => `${(share * 100).toFixed(1)}%`;

/** Why a capture during which `seen` was seen says nothing; none where it counts. */
export function inconclusive(seen: unknown): string | undefined {
	const valid =
		Array.isArray(seen) &&
		seen.every((each) => Array.isArray(each) && each.length === 3 && each.every((n) => Number.isFinite(n)));
	const found = valid ? competing(seen as Ticks[]) : undefined;
	if (found === undefined)
		return "Inconclusive: the capture doesn't show that the host was quiet for its whole length";
	if (found.mean <= MEAN_MAX && found.peak <= PEAK_MAX) return undefined;
	const { mean, peak } = found;
	return `Inconclusive: other work took the host, mean ${percent(mean)} (limit ${percent(MEAN_MAX)}), 30 s peak ${percent(peak)} (limit ${percent(PEAK_MAX)})`;
}
