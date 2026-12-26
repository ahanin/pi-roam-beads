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
	coldRows: [500, 500],
	refreshRows: [500, 500],
	warmRows: [0, 0],
	searchRows: [100, 100],
	coldBytes: [524288, 524288],
	refreshBytes: [524288, 524288],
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
 * Measured and shown, with no ceiling: what follows a look of a large store until it has read all, after the first look
 * and after one edit, and how long an edit outside the first page takes to be read (a title, which bd dates, and a label,
 * which it doesn't). None where a fixture fits one page.
 */
export const reported = [
	"coldBackgroundMs",
	"coldBackgroundCommands",
	"coldBackgroundRows",
	"coldBackgroundBytes",
	"editBackgroundMs",
	"editBackgroundCommands",
	"editBackgroundRows",
	"editBackgroundBytes",
	"outsideVisibleMs",
	"outsideLabelVisibleMs",
] as const;
export type Metric = keyof typeof budgets;
export type Reported = (typeof reported)[number];
export type Sample = { fixture: string; metric: string; value: number };
type Pair = { metric: Metric | Reported; p50: number; p95: number };
type Report = Record<string, Pair>;
export function summarize(samples: Sample[]): Report {
	const expected = new Map<string, { metric: Metric; values: number[] }>();
	for (const name of names)
		for (const metric of Object.keys(budgets) as Metric[]) {
			if (Object.hasOwn(freshness, metric) && name !== "small" && name !== "active") continue;
			expected.set(`${name}.${metric}`, { metric, values: [] });
		}
	const shown = new Map<string, { metric: Reported; values: number[] }>();
	for (const { fixture, metric, value } of samples) {
		const key = `${fixture}.${metric}`;
		const extra = reported.find((each) => each === metric);
		if (extra !== undefined && names.some((name) => name === fixture) && Number.isFinite(value) && value >= 0) {
			const had = shown.get(key) ?? { metric: extra, values: [] };
			had.values.push(value);
			shown.set(key, had);
			continue;
		}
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
	for (const [key, { metric, values }] of shown) {
		values.sort((a, b) => a - b);
		result[key] = { metric, p50: values[Math.ceil(values.length * 0.5) - 1]!, p95: values.at(-1)! };
	}
	return result;
}
export function check(current: Report, baseline: Report) {
	const errors: string[] = [];
	for (const [key, pair] of Object.entries(current)) {
		const { metric } = pair;
		if (!(metric in budgets)) continue;
		const [median, tail] = budgets[metric as Metric];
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
