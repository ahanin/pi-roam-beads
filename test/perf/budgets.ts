import { names } from "./fixtures.ts";

// Absolute p50/p95 ceilings. A single ceiling applies to both percentiles.
const freshness = { freshMs: [2000, 5000], contendedWriteMs: [500, 1500], idleCommands20s: [2, 2] };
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
export type Metric = keyof typeof budgets | (typeof reported)[number];
const metrics: readonly Metric[] = [...(Object.keys(budgets) as (keyof typeof budgets)[]), ...reported];
export type Sample = { fixture: string; metric: string; value: number };
type Pair = { metric: Metric; p50: number; p95: number };
type Report = Record<string, Pair>;
export function summarize(samples: Sample[]): Report {
	const expected = new Map<string, { metric: Metric; values: number[] }>();
	for (const name of names)
		for (const metric of metrics) {
			if (Object.hasOwn(freshness, metric) && name !== "small" && name !== "active") continue;
			expected.set(`${name}.${metric}`, { metric, values: [] });
		}
	for (const { fixture, metric, value } of samples) {
		const key = `${fixture}.${metric}`;
		const values = expected.get(key)?.values;
		if (
			!values ||
			!Number.isFinite(value) ||
			value < 0 ||
			(value === 0 && metric !== "idleCommands20s" && metric !== "warmRows")
		)
			throw Error(`Invalid sample: ${key} ${value}`);
		values.push(value);
	}
	const result: Report = {};
	for (const [key, { metric, values }] of expected) {
		const size = key.endsWith(".idleCommands20s") ? 1 : 5;
		if (values.length !== size) throw Error(`${key}: expected ${size} observations; got ${values.length}`);
		values.sort((a, b) => a - b);
		result[key] = { metric, p50: values[Math.ceil(size * 0.5) - 1]!, p95: values[size - 1]! };
	}
	return result;
}
export function check(current: Report, baseline: Report) {
	const errors: string[] = [];
	for (const [key, pair] of Object.entries(current)) {
		const { metric } = pair;
		if (!(metric in budgets)) continue;
		const [median, tail] = budgets[metric as keyof typeof budgets];
		const factor = metric.endsWith("Ms") ? 1.25 : metric.endsWith("KiB") ? 1.15 : 1;
		for (const p of ["p50", "p95"] as const) {
			const absolute = p === "p50" ? median : tail;
			const relative = baseline[key]![p] * factor;
			if (pair[p] > absolute) errors.push(`${key} ${p}: ${pair[p]} > absolute ${absolute}`);
			if (pair[p] > relative) errors.push(`${key} ${p}: ${pair[p]} > regression limit ${relative}`);
		}
	}
	return errors;
}
