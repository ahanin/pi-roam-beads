import { type Fixture, names } from "./fixtures.ts";

/** p50 and p95. */
type Ceiling = readonly [number, number];

// Absolute p50/p95 ceilings. A single ceiling applies to both percentiles.
const freshness = { freshMs: [2000, 5000], contendedWriteMs: [500, 1500], idleCommands20s: [2, 2] } as const;
export const budgets = {
	coldMs: [2000, 4000],
	warmMs: [300, 800],
	refreshMs: [1500, 3000],
	searchMs: [500, 1500],
	coldCommands: [8, 8],
	warmCommands: [1, 1],
	refreshCommands: [5, 5],
	warmRows: [0, 0],
	searchRows: [100, 100],
	warmBytes: [4096, 4096],
	searchBytes: [65536, 65536],
	searchCommands: [1, 1],
	editBytes: [8192, 8192],
	readerKiB: [262144, 327680],
	bdKiB: [393216, 524288],
	firstRowMs: [250, 500],
	inputMs: [60, 100],
	domRows: [200, 200],
	...freshness,
} as const;
/**
 * Measured and shown, with no ceiling: a look reads the whole active set, and bd's time hardly depends on the rows it is
 * asked for (5,200 active: 125 rows 0.36 s, 1,000 rows 0.39 s, all of them 0.42 s and 1.5 MB).
 */
export const reported = ["coldRows", "refreshRows", "coldBytes", "refreshBytes"] as const;

const fresh: Ceiling = budgets.freshMs;
/**
 * A change whose signal was missed: a pane in sight looks again every 15 s without one, then has the ordinary 5 s. Chosen
 * by who implemented it, not agreed on beforehand (`docs/performance.md`).
 */
const missed: Ceiling = [20_000, 20_000];
/** What each scenario of `matrix.ts` observes in one repetition, and its ceiling; none: shown, not judged. */
const matrix: Readonly<Record<string, { readonly times: number; readonly ceiling?: Ceiling }>> = {
	comesIntoSight: { times: 1, ceiling: fresh },
	externalStatus: { times: 1, ceiling: fresh },
	externalClose: { times: 1, ceiling: fresh },
	externalReopen: { times: 1, ceiling: fresh },
	externalCreate: { times: 1, ceiling: fresh },
	threePanes: { times: 2, ceiling: fresh },
	burst: { times: 1, ceiling: fresh },
	burstAfter: { times: 1, ceiling: fresh },
	paneClaim: { times: 1, ceiling: fresh },
	paneClose: { times: 1, ceiling: fresh },
	paneReopen: { times: 1, ceiling: fresh },
	paneCreate: { times: 1, ceiling: fresh },
	agentMidTurn: { times: 1, ceiling: fresh },
	missedSignal: { times: 1, ceiling: missed },
	contendedWriteMs: { times: 15, ceiling: budgets.contendedWriteMs },
	idleCommands20s: { times: 1, ceiling: budgets.idleCommands20s },
	// Holds the edit's own write too.
	paneFromPress: { times: 4 },
};
const MATRIX = "matrix.";

/** The fixtures that real panes are watched on. */
export const watched = ["small", "active"] as const satisfies readonly Fixture[];

export type Metric = keyof typeof budgets | (typeof reported)[number];
export type Sample = { fixture: string; metric: string; value: number };
type Pair = { readonly p50: number; readonly p95: number };
/** By fixture and metric, `small.coldMs`; the freshness matrix's as `small.matrix.burst`. */
export type Report = ReadonlyMap<string, Pair>;

/** One group of observations a capture has to hold. */
type Group = {
	readonly fixture: Fixture;
	readonly metric: string;
	readonly size: number;
	readonly ceiling?: Ceiling;
	/** The accepted baseline was taken before this was measured. */
	readonly newer: boolean;
};

/**
 * Agreed exceptions, each by name: the plugin wraps bd, so where bd alone takes the time a measure only may not get worse
 * than the baseline (no `ceiling`); a near miss has a ceiling of its own and an issue to remove it by.
 */
export const exceptions: Readonly<Record<string, { readonly ceiling?: Ceiling; readonly why: string }>> = {
	"history.searchMs": {
		why: "bd's own query over title, description and notes of 50,200 issues takes 1.6 s (prb-7rv)",
	},
	"epics.refreshCommands": { ceiling: [6, 6], why: "one command per level of closed parents (prb-eaz)" },
};

/** The repetitions of a capture. */
export const REPS = 5;

const isWatched = (fixture: string) => watched.some((each) => each === fixture);

/** Everything a capture has to hold. */
export const groups: ReadonlyMap<string, Group> = new Map(
	names.flatMap((fixture) => {
		const group = (metric: string, size: number, newer: boolean, ceiling?: Ceiling): [string, Group] => [
			`${fixture}.${metric}`,
			{ fixture, metric, size, newer, ...(ceiling && { ceiling }) },
		];
		const size = (metric: string, times = 1) => (metric === "idleCommands20s" ? 1 : REPS * times);
		return [
			...Object.entries(budgets)
				.filter(([metric]) => isWatched(fixture) || !Object.hasOwn(freshness, metric))
				.map(([metric, ceiling]) => group(metric, size(metric), fixture === "epics", ceiling)),
			...reported.map((metric) => group(metric, size(metric), true)),
			...(isWatched(fixture)
				? Object.entries(matrix).map(([metric, { times, ceiling }]) =>
						group(MATRIX + metric, size(metric, times), true, ceiling),
					)
				: []),
		];
	}),
);

/** Nearest rank. */
export function percentiles(values: readonly number[]): Pair {
	const sorted = [...values].sort((a, b) => a - b);
	const at = (share: number) => sorted[Math.ceil(sorted.length * share) - 1]!;
	return { p50: at(0.5), p95: at(0.95) };
}

/** Another pane can show an edit before the writing command has ended: then it took no time. */
const mayBeNothing = (metric: string) =>
	metric === "warmRows" || metric.endsWith("idleCommands20s") || metric.startsWith(`${MATRIX}pane`);

/** The percentiles of every whole group, and what is wrong with `samples`. */
export function summarize(samples: readonly Sample[]): { report: Report; problems: Map<string, string> } {
	const found = new Map<string, number[]>([...groups.keys()].map((key) => [key, []]));
	const problems = new Map<string, string>();
	for (const { fixture, metric, value } of samples) {
		const key = `${fixture}.${metric}`;
		if (!found.has(key) || !Number.isFinite(value) || value < 0 || (value === 0 && !mayBeNothing(metric)))
			problems.set(key, `Invalid observation: ${key} ${value}`);
		found.get(key)?.push(value);
	}
	const report = new Map<string, Pair>();
	for (const [key, values] of found) {
		const { size } = groups.get(key)!;
		if (values.length !== size) problems.set(key, `${key}: expected ${size} observations, got ${values.length}`);
		if (!problems.has(key)) report.set(key, percentiles(values));
	}
	return { report, problems };
}

/** How much of its baseline a measure may reach. */
function growth(metric: string) {
	if (metric.endsWith("KiB")) return 1.15;
	if (metric.endsWith("idleCommands20s")) return 1;
	return metric.endsWith("Ms") || metric.startsWith(MATRIX) ? 1.25 : 1;
}

/** What exceeds `ceiling`, as `key`. */
export function exceeding(key: string, pair: Pair, ceiling: Ceiling, kind = "absolute"): string[] {
	return (["p50", "p95"] as const).flatMap((p, i) =>
		pair[p] > ceiling[i]! ? [`${key} ${p}: ${pair[p]} > ${kind} ${ceiling[i]}`] : [],
	);
}

/**
 * Everything that keeps the capture `candidate` from passing. `unmatched`: the groups `baseline` was taken without, which
 * are held to their absolute budgets alone; it may lack only what was not measured then.
 */
export function check(candidate: readonly Sample[], baseline: readonly Sample[]) {
	const current = summarize(candidate);
	const before = summarize(baseline);
	const errors = [...current.problems.values()];
	const unmatched: string[] = [];
	const taken = new Set(baseline.map(({ fixture, metric }) => `${fixture}.${metric}`));
	for (const [key, problem] of before.problems)
		if (taken.has(key) || !groups.get(key)?.newer) errors.push(`Baseline: ${problem}`);
	for (const [key, { metric, ceiling }] of groups) {
		if (!taken.has(key)) unmatched.push(key);
		const pair = current.report.get(key);
		// Missing: said above.
		if (pair === undefined || ceiling === undefined) continue;
		const exception = exceptions[key];
		const most = exception === undefined ? ceiling : exception.ceiling;
		if (most) errors.push(...exceeding(key, pair, most));
		const had = before.report.get(key);
		const grown = growth(metric);
		if (had) errors.push(...exceeding(key, pair, [had.p50 * grown, had.p95 * grown], "regression limit"));
		// Without either limit an exception would judge nothing.
		else if (!most) errors.push(`${key}: an exception without a ceiling needs a baseline`);
	}
	return { errors, unmatched, current: current.report, before: before.report };
}
