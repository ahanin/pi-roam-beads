import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
export const names = ["small", "active", "history", "wide", "deep", "dense", "epics"] as const;
export type Fixture = (typeof names)[number];
const sizes = { small: 32, active: 5200, history: 50200, wide: 1500, deep: 128, dense: 300, epics: 1200 };
const id = (n: number) => `perf-${String(n).padStart(5, "0")}`;

/**
 * `epics` is made of groups of this many: 14 open and 3 closed tasks, the open epic they belong to, and the closed epics
 * above it, two levels. Only the first of those is named by an open issue, so a read has to look further up once.
 */
const GROUP = 20;
const EPIC = 17;
function inGroup(i: number) {
	const place = i % GROUP;
	return {
		epic: place >= EPIC,
		closed: place > EPIC || (place >= 14 && place < EPIC),
		parent: place < EPIC ? i - place + EPIC : place < GROUP - 1 ? i + 1 : undefined,
	};
}

export const needle = (fixture: Fixture) => id(sizes[fixture]);
export function rows(name: Fixture) {
	return Array.from({ length: sizes[name] }, (_, i) => {
		const n = i + 1;
		const group = name === "epics" ? inGroup(i) : undefined;
		const closed = group?.closed ?? (name === "history" && n > 200);
		const at = new Date(Date.UTC(2024, 0, 1, 0, 0, -n)).toISOString();
		const named =
			group !== undefined
				? group.parent === undefined
					? []
					: [group.parent]
				: name === "dense"
					? Array.from({ length: Math.min(10, i) }, (_, j) => i - 1 - j)
					: i > 0 && (name === "wide" || name === "deep")
						? [name === "wide" ? 0 : i - 1]
						: [];
		return {
			id: id(n),
			title: `Issue ${n}`,
			description: n === sizes[name] ? "needle" : "ordinary text",
			created_at: at,
			updated_at: at,
			closed_at: closed ? at : undefined,
			status: closed ? "closed" : "open",
			priority: 2,
			issue_type: group?.epic ? "epic" : "task",
			dependencies: named.map((other) => ({
				issue_id: id(n),
				depends_on_id: id(other + 1),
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
