// Before and after as Markdown, for a terminal and for docs/performance.md.
import { groups, type Report, watched } from "./budgets.ts";
import { names } from "./fixtures.ts";

const line = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;

/** p50/p95 of every measure in `before` and in `after`, one where both are the same; `after` is pending without one. */
export function table(before: Report, after?: Report): string {
	const cell = (report: Report, key: string) => {
		const pair = report.get(key);
		if (pair === undefined) return "none";
		const [p50, p95] = [Math.round(pair.p50), Math.round(pair.p95)];
		return p50 === p95 ? `${p50}` : `${p50}/${p95}`;
	};
	const block = (columns: readonly string[], metrics: ReadonlySet<string>) =>
		[
			line(["Metric", ...columns]),
			line(["---", ...columns.map(() => "---:")]),
			...[...metrics].map((metric) => {
				const row = columns.map((fixture) => {
					const key = `${fixture}.${metric}`;
					if (!groups.has(key)) return "—";
					return `${cell(before, key)} → ${after === undefined ? "pending" : cell(after, key)}`;
				});
				return line([metric, ...row]);
			}),
		].join("\n");
	const metrics = [...groups.values()].map((group) => group.metric);
	const matrix = metrics.filter((metric) => metric.startsWith("matrix."));
	const rest = metrics.filter((metric) => !metric.startsWith("matrix."));
	return `${block(names, new Set(rest))}\n\n${block(watched, new Set(matrix))}`;
}
