// A store too large for one page, against the machine's own `bd` (skipped where it isn't installed): what a look reads,
// that every issue is reached page by page, and that what a page leaves outside is resolved.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { ACTIVE_PAGE, listIssues } from "../active.ts";
import { PAGE_BYTES } from "../bd.ts";
import type { Issue } from "../contract.ts";
import { activePage } from "../pages.ts";
import { indexOf, pathOf } from "../tree.ts";
import { rows } from "./perf/fixtures.ts";

const installed = spawnSync("bd", ["version"]).status === 0;

const FAR = new Date(Date.now() + 3 * 86_400_000).toISOString();
/** The instant `at` seconds into 2024. */
const time = (at: number) => new Date(Date.UTC(2024, 0, 1, 0, 0, at)).toISOString();

const row = (id: string, at: number, more: object = {}) => ({
	id,
	title: `Title ${id}`,
	status: "open",
	priority: 2,
	issue_type: "task",
	created_at: time(at),
	updated_at: time(at),
	...more,
});
const links = (id: string, ...to: (readonly [string, string])[]) => ({
	dependencies: to.map(([on, type]) => ({ issue_id: id, depends_on_id: on, type, created_at: time(0) })),
});

function store(imported: object[], extra: (bd: (...args: string[]) => string) => void = () => {}) {
	const folder = mkdtempSync(join(tmpdir(), "pi-beads-paged-"));
	const bd = (...args: string[]) => execFileSync("bd", args, { cwd: folder, encoding: "utf8", stdio: "pipe" }).trim();
	execFileSync("git", ["init", "-q"], { cwd: folder });
	bd("init", "--prefix", "t", "--non-interactive");
	bd("config", "set", "status.custom", "a1:active,w1:wip,f1:frozen,d1:done");
	execFileSync("bd", ["import", "-"], {
		cwd: folder,
		input: `${imported.map((each) => JSON.stringify(each)).join("\n")}\n`,
		stdio: "pipe",
		maxBuffer: 32 * 1024 * 1024,
	});
	extra(bd);
	return { folder, env: new NodeExecutionEnv({ cwd: folder }), bd };
}

type Store = ReturnType<typeof store>;

/** The first look's issues and every further page; each page checked to be bounded. */
async function everything({ env, folder }: Store) {
	const first = await listIssues(env, folder, context);
	const all = new Map(first.issues.map((issue) => [issue.id, issue]));
	let next = first.next;
	let pages = 0;
	while (next !== undefined) {
		const page = await activePage(env, folder, next, first.statuses, context);
		assert.ok(page.issues.length <= 2 * 100, `${page.issues.length} on one page`);
		for (const issue of page.issues) all.set(issue.id, issue);
		next = page.next;
		assert.ok(++pages < 80, "pages that end");
	}
	return { first, all };
}

const open = (issues: Iterable<Issue>) =>
	[...issues]
		.filter((issue) => issue.category !== "done")
		.map((issue) => issue.id)
		.sort();

describe("a store larger than a page", { skip: !installed }, () => {
	let mixed: Store;
	const filler = Array.from({ length: 150 }, (_, at) => `t-new${String(at).padStart(3, "0")}`);
	/** More of one instant than two pages hold. */
	const tied = Array.from({ length: 260 }, (_, at) => `t-tie${String(at).padStart(3, "0")}`);
	const standing = ["cond", "waits", "external", "blocked", "future", "past", "custom", "frozen", "decision"];

	before(() => {
		mixed = store(
			[
				// Old: outside the first page.
				row("t-root", 1, { issue_type: "epic" }),
				row("t-blocker", 2),
				row("t-working", 3, { status: "in_progress", ...links("t-working", ["t-root", "parent-child"]) }),
				row("t-mine", 4, { status: "w1" }),
				row("t-person", 5, { labels: ["human"] }),
				row("t-under-old", 6, links("t-under-old", ["t-root", "parent-child"])),
				row("t-done-child", 7, {
					status: "closed",
					closed_at: time(8),
					...links("t-done-child", ["t-root", "parent-child"]),
				}),
				row("t-shipped", 9, { status: "d1" }),
				...tied.map((id) => row(id, 100)),
				// New: the first page.
				...filler.map((id, at) => row(id, 1000 + at)),
				row("t-child", 2000, links("t-child", ["t-root", "parent-child"])),
				row("t-held", 2001, links("t-held", ["t-blocker", "blocks"])),
				row("t-cond", 2002, links("t-cond", ["t-blocker", "conditional-blocks"])),
				row("t-waits", 2003, links("t-waits", ["t-root", "waits-for"])),
				row("t-external", 2004),
				row("t-blocked", 2005, links("t-blocked", ["t-held", "blocks"])),
				row("t-future", 2006, { defer_until: FAR }),
				row("t-past", 2007, { defer_until: time(0) }),
				row("t-custom", 2008, { status: "a1" }),
				row("t-frozen", 2009, { status: "f1" }),
				row("t-decision", 2010, { issue_type: "decision" }),
			],
			(bd) => bd("dep", "add", "t-external", "external:other:api"),
		);
	});
	after(() => rmSync(mixed.folder, { recursive: true, force: true }));

	it("reads a page, what is under way or waits for a person, and what these name", async () => {
		const read = await listIssues(mixed.env, mixed.folder, context);
		const by = new Map(read.issues.map((issue) => [issue.id, issue]));
		const total = filler.length + tied.length + 6 + 11;
		assert.equal(read.total, total);
		assert.ok(read.issues.length <= ACTIVE_PAGE + 100 && read.next !== undefined);
		for (const id of ["t-working", "t-mine", "t-person"]) assert.ok(by.has(id), `${id} however old`);
		assert.equal(by.get("t-child")?.parent, "t-root");
		assert.ok(by.has("t-root") && by.has("t-blocker"), "what the page names");
		// The epic's children: two open ones and a closed one listed or not, one done as bd counts.
		assert.deepEqual([by.get("t-root")?.childCount, by.get("t-root")?.childDone], [4, 1]);
		assert.deepEqual(by.get("t-held")?.blockers, ["t-blocker"]);
	});

	it("says what is blocked and ready as bd does, for what it reads", async () => {
		const read = await listIssues(mixed.env, mixed.folder, context);
		const bdSays = (...args: string[]) =>
			new Set((JSON.parse(mixed.bd(...args, "--json")) as { id: string }[]).map((each) => each.id));
		const blocked = bdSays("blocked");
		const ready = bdSays("ready", "--limit", "0");
		const here = read.issues.filter((issue) => issue.category !== "done");
		for (const id of standing) assert.ok(here.some((issue) => issue.id === `t-${id}`));
		assert.deepEqual(
			here.filter((issue) => issue.blockers.length > 0).map((issue) => issue.id),
			here.filter((issue) => blocked.has(issue.id)).map((issue) => issue.id),
		);
		assert.deepEqual(
			here.filter((issue) => issue.ready).map((issue) => issue.id),
			here.filter((issue) => ready.has(issue.id)).map((issue) => issue.id),
		);
	});

	it("reaches every issue page by page, through many made at one instant", async () => {
		const { first, all } = await everything(mixed);
		const listed = JSON.parse(mixed.bd("list", "--all", "--flat", "--include-gates", "--limit", "0", "--json")) as {
			id: string;
			status: string;
		}[];
		assert.deepEqual(
			open(all.values()),
			listed
				.filter((each) => each.status !== "closed" && each.status !== "d1")
				.map((each) => each.id)
				.sort(),
		);
		assert.equal(open(all.values()).length, first.total);
	});

	it("shows an edit to an issue the look doesn't hold, once its page is read", async () => {
		const first = await listIssues(mixed.env, mixed.folder, context);
		assert.equal(
			first.issues.find((issue) => issue.id === "t-under-old"),
			undefined,
		);
		mixed.bd("update", "t-under-old", "--title", "Renamed");
		const second = await listIssues(mixed.env, mixed.folder, context, first);
		assert.deepEqual(second.issues, first.issues);
		const { all } = await everything(mixed);
		assert.equal(all.get("t-under-old")?.title, "Renamed");
	});

	it("cuts a page heavy with relations for its bytes, and still reaches every issue", async () => {
		const ids = Array.from({ length: 200 }, (_, at) => `t-${String(at).padStart(3, "0")}`);
		const dense = store(
			ids.map((id, at) =>
				row(id, at, links(id, ...ids.slice(Math.max(0, at - 40), at).map((on) => [on, "related"] as const))),
			),
		);
		try {
			// The largest answer read to its end, and whether one was ended for its bytes.
			let most = 0;
			let ended = false;
			const exec = dense.env.exec.bind(dense.env);
			dense.env.exec = (argv, options, ctx) => {
				let size = 0;
				return exec(
					argv,
					{
						...options,
						onOutput: (text, c, info) => {
							if (info.stream === "stdout") size += text.length;
							options?.onOutput?.(text, c, info);
						},
					},
					ctx,
				).then((result) => {
					if (result.ok) most = Math.max(most, size);
					else ended = true;
					return result;
				});
			};
			const { all } = await everything(dense);
			assert.equal(all.size, ids.length);
			assert.ok(ended, "a page was ended and asked for smaller");
			assert.ok(most <= PAGE_BYTES, `${most} bytes from one command`);
		} finally {
			rmSync(dense.folder, { recursive: true, force: true });
		}
	});

	it("reaches all of more than 5,000 active issues", async () => {
		const active = store(rows("active"));
		try {
			const { first, all } = await everything(active);
			assert.deepEqual([first.total, all.size], [5200, 5200]);
		} finally {
			rmSync(active.folder, { recursive: true, force: true });
		}
	});

	it("resolves the parent of a wide tree, and the parents above a deep one, outside the page", async () => {
		// One old epic over 300 issues, and a chain of 150 of which only the lowest are new.
		const chain = Array.from({ length: 150 }, (_, at) => `t-c${String(at).padStart(3, "0")}`);
		const tree = store([
			row("t-wide", 1, { issue_type: "epic" }),
			...Array.from({ length: 300 }, (_, at) => {
				const id = `t-w${String(at).padStart(3, "0")}`;
				return row(id, 100 + at, links(id, ["t-wide", "parent-child"]));
			}),
			...chain.map((id, at) => row(id, 1000 + at, at === 0 ? {} : links(id, [chain[at - 1]!, "parent-child"]))),
		]);
		try {
			const { first, all } = await everything(tree);
			assert.equal(all.size, 451);
			const by = new Map(first.issues.map((issue) => [issue.id, issue]));
			assert.deepEqual([by.get("t-wide")?.childCount, by.get("t-wide")?.childDone], [300, 0]);
			const partial = indexOf(first.issues);
			const progress = partial.progressOf(partial.byId.get("t-wide")!);
			assert.deepEqual([progress.closed, progress.total, progress.partial], [0, 300, true]);
			const whole = indexOf([...all.values()]);
			assert.equal(pathOf(whole, whole.byId.get(chain.at(-1)!)!).length, 149);
		} finally {
			rmSync(tree.folder, { recursive: true, force: true });
		}
	});
});
