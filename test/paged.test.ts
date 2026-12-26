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
import { ACTIVE_PAGE, ATTENTION_MAX, completeRead, type Listed, listIssues } from "../active.ts";
import { PAGE_BYTES } from "../bd.ts";
import type { Issue } from "../contract.ts";
import { EVERYTHING_OPEN, findIn } from "../filter.ts";
import { nowOf } from "../now.ts";
import { parseBlocked, parseList, parseReady, parseStatuses } from "../parse.ts";
import { indexOf, type Node, pathOf } from "../tree.ts";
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

/** The read behind a look, with nothing to wait for. */
const completed = (env: NodeExecutionEnv, folder: string, listed: Listed, most?: number) =>
	completeRead(env, folder, listed, async () => {}, context, most);

/** The first look, and what completing it comes to. */
async function everything({ env, folder }: Store) {
	const first = await listIssues(env, folder, context);
	const full = await completed(env, folder, first);
	return { first, full, all: new Map(full.issues.map((issue) => [issue.id, issue])) };
}

/** The issues as main reads them: everything at once, with bd's own lists of what is blocked and ready. */
function unbounded({ bd }: Store): Issue[] {
	const json = (...args: string[]) => bd(...args, "--json");
	const standing = {
		categories: parseStatuses(json("statuses")),
		blockers: parseBlocked(json("blocked")),
		ready: parseReady(json("ready", "--limit", "0")),
	};
	const listed = json("list", "--all", "--flat", "--limit", "0", "--brief", "--include-gates");
	return parseList(listed, standing).issues;
}

/** What a person sees of `issues`: the open ones, the tree, the views, the Now page and how far each open one is. */
function seen(issues: readonly Issue[]) {
	const index = indexOf(issues);
	const ids = (list: readonly { readonly id: string }[]) => list.map((each) => each.id);
	const shape = (nodes: readonly Node[]): unknown => nodes.map((node) => [node.issue.id, shape(node.children)]);
	const view = (name: "open" | "ready" | "blocked" | "due") => {
		const found = findIn(index, issues, { ...EVERYTHING_OPEN, view: name }, new Set());
		return [found.count, found.kind === "tree" ? shape(found.nodes) : ids(found.issues)];
	};
	const now = nowOf(index, issues, Date.now());
	const streams = (list: typeof now.active) =>
		list.map((stream) => [
			stream.epic?.id,
			ids(stream.working),
			ids(stream.next),
			ids(stream.finished).sort(),
			ids(stream.made).sort(),
		]);
	const open = issues
		.filter((issue) => issue.category !== "done")
		.sort((a, b) => a.id.localeCompare(b.id))
		.map(({ childCount: _count, childDone: _done, blockers, ...issue }) => {
			const { closed, total } = index.progressOf(index.byId.get(issue.id)!);
			return { ...issue, blockers: [...blockers].sort(), progress: `${closed}/${total}` };
		});
	return {
		open,
		views: [view("open"), view("ready"), view("blocked"), view("due")],
		needs: now.needs.map((need) => [need.issue.id, need.holds]),
		active: streams(now.active),
		others: streams(now.others),
		loose: now.loose === undefined ? [] : streams([now.loose]),
		counts: [now.inProgress, now.quiet],
	};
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
				row("t-urgent", 10, { priority: 0, due_at: time(20) }),
				// A task over tasks, one of them closed; a closed parent over an open one; a blocker done as bd doesn't count.
				row("t-task", 11),
				row("t-task-open", 12, links("t-task-open", ["t-task", "parent-child"])),
				row("t-task-done", 13, {
					status: "closed",
					closed_at: time(14),
					...links("t-task-done", ["t-task", "parent-child"]),
				}),
				row("t-shut", 15, { status: "closed", closed_at: time(16), issue_type: "epic" }),
				row("t-orphan", 17, links("t-orphan", ["t-shut", "parent-child"])),
				row("t-freed", 18, links("t-freed", ["t-done-child", "blocks"])),
				row("t-shipless", 19, links("t-shipless", ["t-shipped", "blocks"])),
				row("t-idle-epic", 20, { issue_type: "epic" }),
				row("t-both", 21, links("t-both", ["t-root", "parent-child"], ["t-blocker", "blocks"])),
				row("t-off", 22, { status: "deferred" }),
				row("t-off-child", 23, links("t-off-child", ["t-off", "parent-child"])),
				row("t-stuck", 24, links("t-stuck", ["t-blocker", "blocks"], ["t-done-child", "blocks"])),
				row("t-under-stuck", 25, links("t-under-stuck", ["t-stuck", "parent-child"])),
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
		const total = filler.length + tied.length + 6 + 11 + 12;
		assert.equal(read.total, total);
		assert.ok(read.issues.length <= ACTIVE_PAGE + ATTENTION_MAX && !read.complete);
		for (const id of ["t-urgent", "t-working", "t-mine", "t-person"]) assert.ok(by.has(id), `${id} however old`);
	});

	it("completes what it read to what a read of everything shows", async () => {
		mixed.bd("close", mixed.bd("create", "Just done", "--parent", "t-root", "--silent"));
		const { full } = await everything(mixed);
		assert.equal(full.complete, true);
		assert.equal(full.total, open(full.issues).length);
		const whole = unbounded(mixed);
		assert.deepEqual(seen(full.issues), seen(whole));
		// What a change leaves alone stays as it is when read again.
		const again = await completed(mixed.env, mixed.folder, full);
		assert.deepEqual(seen(again.issues), seen(whole));
	});

	it("stops past the most it reads by itself, and says so", async () => {
		const first = await listIssues(mixed.env, mixed.folder, context);
		const held = await completed(mixed.env, mixed.folder, first, 250);
		assert.equal(held.complete, false);
		assert.ok(open(held.issues).length >= 250 && open(held.issues).length < held.total);
	});

	it("says without a shell what is blocked, from bd's whole list", async () => {
		const env = new NodeExecutionEnv({ cwd: mixed.folder });
		const exec = env.exec.bind(env);
		env.exec = async (argv, options, ctx) =>
			argv[0] === "sh"
				? ({ ok: false, error: { code: "spawn_error", message: "no sh" } } as Awaited<ReturnType<typeof exec>>)
				: exec(argv, options, ctx);
		const { full } = await everything({ ...mixed, env });
		assert.deepEqual(seen(full.issues), seen(unbounded(mixed)));
	});

	it("shows a change to an issue outside the first page: its own time at the next look, the rest once completed", async () => {
		const { full } = await everything(mixed);
		mixed.bd("update", "t-under-old", "--title", "Renamed");
		mixed.bd("label", "add", "t-tie000", "quiet");
		mixed.bd("delete", "t-tie001", "--force");
		const looked = await listIssues(mixed.env, mixed.folder, context, full);
		const by = (listed: Listed) => new Map(listed.issues.map((issue) => [issue.id, issue]));
		assert.equal(by(looked).get("t-under-old")?.title, "Renamed");
		const after = await completed(mixed.env, mixed.folder, looked);
		assert.deepEqual(by(after).get("t-tie000")?.labels, ["quiet"]);
		assert.equal(by(after).has("t-tie001"), false);
		assert.deepEqual(seen(after.issues), seen(unbounded(mixed)));
	});

	it("cuts a look's page heavy with relations for its bytes, and still reaches every issue", async () => {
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
			// The ceiling holds for the look people wait for; the read behind it takes everything in one list.
			const first = await listIssues(dense.env, dense.folder, context);
			assert.ok(ended, "a page was ended and asked for smaller");
			assert.ok(most <= PAGE_BYTES, `${most} bytes from one command`);
			const full = await completed(dense.env, dense.folder, first);
			assert.equal(open(full.issues).length, ids.length);
		} finally {
			rmSync(dense.folder, { recursive: true, force: true });
		}
	});

	it("reaches all of more than 5,000 active issues", async () => {
		const active = store(rows("active"));
		try {
			const { first, full, all } = await everything(active);
			assert.deepEqual([first.total, full.total, all.size, full.complete], [5200, 5200, 5200, true]);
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
			// Before it is completed, what isn't read doesn't count as closed.
			const partial = indexOf([...by.values()]);
			assert.equal(partial.progressOf(partial.byId.get("t-wide") ?? [...by.values()][0]!).closed, 0);
			const whole = indexOf([...all.values()]);
			assert.equal(pathOf(whole, whole.byId.get(chain.at(-1)!)!).length, 149);
			const progress = whole.progressOf(whole.byId.get("t-wide")!);
			assert.deepEqual([progress.closed, progress.total, progress.partial], [0, 300, false]);
		} finally {
			rmSync(tree.folder, { recursive: true, force: true });
		}
	});
});
