// A large active set, against the machine's own `bd` (skipped where it isn't installed): that a look reads all of it as
// bd says it stands, within its commands, and what of a change each pane is then sent.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { listIssues } from "../active.ts";
import { commitOf, databaseOf } from "../bd.ts";
import type { Issue, IssuesRead } from "../contract.ts";
import { answerOf, type Held, HISTORY_MAX, heldAfter } from "../delta.ts";
import { EVERYTHING_OPEN, findIn } from "../filter.ts";
import { nowOf } from "../now.ts";
import { parseBlocked, parseList, parseReady, parseStatuses } from "../parse.ts";
import { Reader, type Source } from "../reader.ts";
import { Signals } from "../signal.ts";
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
		.map(({ childCount: _count, blockers, ...issue }) => {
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
	[...issues].filter((issue) => issue.category !== "done").map((issue) => issue.id);

/** A reader of `store`, as the server makes it, counting the commands of each look. */
function readerOf({ env, folder }: Store) {
	let commands = 0;
	const counting = new NodeExecutionEnv({ cwd: folder });
	const exec = counting.exec.bind(counting);
	counting.exec = (argv, options, ctx) => {
		commands++;
		return exec(argv, options, ctx);
	};
	const signals = new Signals();
	const source: Source = {
		machine: "m",
		folder,
		database: (c) => databaseOf(counting, folder, c),
		state: (c, database) => signals.state(env, "m", database, () => commitOf(counting, folder, c), c),
		list: (c, had) => listIssues(counting, folder, c, had),
	};
	const reader = new Reader();
	const look = async () => {
		commands = 0;
		const read = await reader.read(source, false, context);
		return { snapshot: read!.snapshot, commands };
	};
	return { look };
}

describe("a large active set", { skip: !installed }, () => {
	let mixed: Store;
	const filler = Array.from({ length: 150 }, (_, at) => `t-new${String(at).padStart(3, "0")}`);
	before(() => {
		mixed = store(
			[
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

	it("reads it as a read of everything shows it: order, tree, views, Now page, parents, blockers and progress", async () => {
		mixed.bd("close", mixed.bd("create", "Just done", "--parent", "t-root", "--silent"));
		const read = await listIssues(mixed.env, mixed.folder, context);
		const whole = unbounded(mixed);
		// Under a parent that is no epic, the closed children long ago aren't read: its count says at least.
		const but = (issues: ReturnType<typeof seen>) => ({
			...issues,
			open: issues.open.map((each) => (each.id === "t-task" ? { ...each, progress: "" } : each)),
		});
		assert.deepEqual(but(seen(read.issues)), but(seen(whole)));
		const index = indexOf(read.issues);
		assert.equal(index.progressOf(index.byId.get("t-task")!).partial, true);
		assert.equal(read.issues.find((issue) => issue.id === "t-root")?.childCount, 6);
		assert.equal(
			read.issues.some((issue) => issue.id === "t-task-done"),
			false,
			"history isn't read",
		);
	});

	it("reads an epic-rich store within a look's commands, and sends two panes each change as what differs", async () => {
		const reader = readerOf(mixed);
		/** A pane: what it holds, and what a look sends it. */
		const pane = () => {
			let held: Held | undefined;
			return {
				take: async () => {
					const { snapshot, commands } = await reader.look();
					const answer: IssuesRead = answerOf(snapshot, held?.version);
					held = heldAfter(held, answer) as Held;
					return { answer, commands };
				},
				get: (id: string) => held!.issues.find((issue) => issue.id === id),
				ids: () => open(held!.issues).sort(),
			};
		};
		const one = pane();
		const two = pane();
		const cold = await one.take();
		// Finding the database is one more, asked for before the look.
		assert.ok(cold.commands <= 8, `${cold.commands} commands cold`);
		await two.take();
		const changed = async (...write: string[]) => {
			// An issue gone without being closed has the statuses asked for too, in case it has a new one.
			const most = write[0] === "delete" ? 6 : 5;
			mixed.bd(...write);
			const first = await one.take();
			assert.ok(first.commands <= most, `${first.commands} commands for ${write[0]}`);
			const second = await two.take();
			assert.deepEqual([first.answer.kind, second.answer.kind], ["changes", "changes"], write.join(" "));
			return first.answer as Extract<IssuesRead, { kind: "changes" }>;
		};
		assert.deepEqual(
			(await changed("comment", "t-held", "Said")).changed.map((issue) => [issue.id, issue.comments]),
			[["t-held", 1]],
		);
		// Readiness: closing a blocker makes what waited ready, and reopening takes it back.
		assert.equal(one.get("t-held")?.ready, false);
		await changed("close", "t-blocker");
		assert.deepEqual([one.get("t-held")?.ready, two.get("t-held")?.blockers], [true, []]);
		await changed("reopen", "t-blocker");
		assert.deepEqual([two.get("t-held")?.ready, two.get("t-blocker")?.category], [false, "active"]);
		await changed("delete", "t-new000", "--force");
		assert.equal(two.get("t-new000"), undefined);
		// A closed issue edited from a terminal shows at the next look.
		mixed.bd("close", "t-new001");
		await one.take();
		await changed("update", "t-new001", "--title", "Edited closed");
		assert.equal(one.get("t-new001")?.title, "Edited closed");
		// Past what a change keeps, a pane gets the whole list again, and is right.
		for (let at = 0; at <= HISTORY_MAX; at++) {
			mixed.bd("update", "t-new002", "--title", `Title ${at}`);
			await one.take();
		}
		assert.equal((await two.take()).answer.kind, "issues");
		assert.deepEqual(two.ids(), one.ids());
	});

	it("reads all of more than 5,000 active issues, and one closed and reopened among them", async () => {
		const active = store(rows("active"));
		try {
			const first = await listIssues(active.env, active.folder, context);
			assert.equal(open(first.issues).length, 5200);
			active.bd("close", "perf-05200");
			const closed = await listIssues(active.env, active.folder, context, first);
			assert.equal(closed.issues.find((issue) => issue.id === "perf-05200")?.category, "done");
			active.bd("reopen", "perf-05200");
			const again = await listIssues(active.env, active.folder, context, closed);
			assert.equal(open(again.issues).length, 5200);
		} finally {
			rmSync(active.folder, { recursive: true, force: true });
		}
	});

	it("reads closed parents above closed parents again without a command for each level", async () => {
		const closed = { status: "closed", closed_at: "2024-01-01T00:00:00Z" };
		const deep = store([
			row("t-a", 1, { issue_type: "epic", ...closed }),
			row("t-b", 2, { issue_type: "epic", ...closed, ...links("t-b", ["t-a", "parent-child"]) }),
			row("t-c", 3, { issue_type: "epic", ...closed, ...links("t-c", ["t-b", "parent-child"]) }),
			row("t-d", 4, { issue_type: "epic", ...links("t-d", ["t-c", "parent-child"]) }),
		]);
		try {
			const reader = readerOf(deep);
			await reader.look();
			execFileSync("bd", ["update", "t-d", "--title", "Changed"], { cwd: deep.folder, stdio: "pipe" });
			const { snapshot, commands } = await reader.look();
			assert.deepEqual(
				snapshot.issues.map((issue) => issue.id),
				["t-a", "t-b", "t-c", "t-d"],
			);
			assert.ok(commands <= 5, `${commands} commands`);
		} finally {
			rmSync(deep.folder, { recursive: true, force: true });
		}
	});

	it("resolves the parent of a wide tree, and the parents above a deep one, however old", async () => {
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
			const read = await listIssues(tree.env, tree.folder, context);
			const all = new Map(read.issues.map((issue) => [issue.id, issue]));
			assert.equal(all.size, 451);
			const whole = indexOf([...all.values()]);
			assert.equal(pathOf(whole, whole.byId.get(chain.at(-1)!)!).length, 149);
			const progress = whole.progressOf(whole.byId.get("t-wide")!);
			assert.deepEqual([progress.closed, progress.total, progress.partial], [0, 300, false]);
		} finally {
			rmSync(tree.folder, { recursive: true, force: true });
		}
	});
});
