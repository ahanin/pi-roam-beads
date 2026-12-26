import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
export const names = ["small", "active", "history", "wide", "deep", "dense"] as const;
export type Fixture = (typeof names)[number];
const sizes = { small: 32, active: 5200, history: 50200, wide: 1500, deep: 128, dense: 300 };
const id = (n: number) => `perf-${String(n).padStart(5, "0")}`;
export const needle = (fixture: Fixture) => id(sizes[fixture]);
export function rows(name: Fixture) {
	return Array.from({ length: sizes[name] }, (_, i) => {
		const n = i + 1;
		const closed = name === "history" && n > 200;
		const at = new Date(Date.UTC(2024, 0, 1, 0, 0, -n)).toISOString();
		const links = name === "dense" ? Math.min(10, i) : name === "wide" || name === "deep" ? Math.min(1, i) : 0;
		return {
			id: id(n),
			title: `Issue ${n}`,
			description: n === sizes[name] ? "needle" : "ordinary text",
			created_at: at,
			updated_at: at,
			closed_at: closed ? at : undefined,
			status: closed ? "closed" : "open",
			priority: 2,
			issue_type: "task",
			dependencies: Array.from({ length: links }, (_, j) => ({
				issue_id: id(n),
				depends_on_id: id(name === "wide" ? 1 : i - j),
				type: name === "dense" ? "blocks" : "parent-child",
				created_at: at,
			})),
		};
	});
}
export function seed(name: Fixture, folder: string) {
	if (
		readdirSync(folder).length ||
		Object.keys(process.env).some((k) => /^(BEADS_|BD_DB|BD_DIR|GIT_DIR|GIT_WORK_TREE)/.test(k))
	)
		throw Error("Need empty disposable folder and no database or repository overrides");
	const cwd = folder;
	execFileSync("git", ["init", "-q"], { cwd });
	const bd = (args: string[], input?: string) =>
		execFileSync("bd", args, { cwd, input, stdio: "pipe", encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
	bd(["init", "--prefix", "perf", "--non-interactive"]);
	bd(
		["import", "-"],
		`${rows(name)
			.map((row) => JSON.stringify(row))
			.join("\n")}\n`,
	);
	if (Number(bd(["count"]).trim()) !== sizes[name]) throw Error(`Incomplete ${name} fixture`);
}

export function repetitions() {
	const n = Number(process.env.REPS ?? 5);
	if (!Number.isSafeInteger(n) || n < 1) throw Error("Invalid REPS");
	return n;
}
