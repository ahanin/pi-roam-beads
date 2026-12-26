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
	listRows: [500, 500],
	readBytes: [524288, 524288],
	editBytes: [8192, 8192],
	readerKiB: [262144, 327680],
	bdKiB: [393216, 524288],
	firstRowMs: [250, 500],
	inputMs: [60, 100],
	domRows: [200, 200],
	...freshness,
} as const;
export type Sample = { fixture: string; metric: string; value: number };
type Pair = { p50: number; p95: number };
type Report = Record<string, Pair>;
export function summarize(samples: Sample[]): Report {
	const expected = new Map<string, number[]>();
	for (const name of names)
		for (const metric of Object.keys(budgets)) {
			if (Object.hasOwn(freshness, metric) && name !== "small" && name !== "active") continue;
			expected.set(`${name}.${metric}`, []);
		}
	for (const { fixture, metric, value } of samples) {
		const key = `${fixture}.${metric}`;
		const values = expected.get(key);
		if (!values || !Number.isFinite(value) || value < 0 || (value === 0 && metric !== "idleCommands20s"))
			throw Error(`Invalid sample: ${key} ${value}`);
		values.push(value);
	}
	const result: Report = {};
	for (const [key, values] of expected) {
		const size = key.endsWith(".idleCommands20s") ? 1 : 5;
		if (values.length !== size) throw Error(`${key}: expected ${size} observations; got ${values.length}`);
		values.sort((a, b) => a - b);
		result[key] = { p50: values[Math.ceil(size * 0.5) - 1]!, p95: values[size - 1]! };
	}
	return result;
}
export function check(current: Report, baseline: Report) {
	const errors: string[] = [];
	for (const [key, pair] of Object.entries(current)) {
		const metric = key.split(".")[1] as keyof typeof budgets;
		const [median, tail] = budgets[metric];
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
