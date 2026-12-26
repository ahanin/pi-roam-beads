// What is read of a large store, against the machine's own `bd` (skipped where it isn't installed): the active work, and
// history in bounded pages on demand.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { type Listed, listIssues } from "../active.ts";

import type { Issue } from "../contract.ts";
import { closedIssues, findIssues, relatedOf } from "../pages.ts";

const installed = spawnSync("bd", ["version"]).status === 0;

describe("reading a store with history", { skip: !installed }, () => {
	let folder: string;
	let env: NodeExecutionEnv;
	const bd = (...args: string[]) => execFileSync("bd", args, { cwd: folder, encoding: "utf8", stdio: "pipe" }).trim();
	const load = (rows: object[]) =>
		execFileSync("bd", ["import", "-"], {
			cwd: folder,
			input: `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`,
			stdio: "pipe",
		});
	const OLD = "2024-01-01T00:00:00Z";
	const row = (id: string, more: object = {}) => ({
		id,
		title: `Title ${id}`,
		status: "open",
		priority: 2,
		issue_type: "task",
		created_at: OLD,
		updated_at: OLD,
		...more,
	});
	const closed = (id: string, at = OLD, more: object = {}) => row(id, { status: "closed", closed_at: at, ...more });
	const under = (id: string, parent: string) => ({
		dependencies: [{ issue_id: id, depends_on_id: parent, type: "parent-child", created_at: OLD }],
	});

	before(() => {
		folder = mkdtempSync(join(tmpdir(), "pi-beads-pages-"));
		execFileSync("git", ["init", "-q"], { cwd: folder });
		env = new NodeExecutionEnv({ cwd: folder });
		bd("init", "--prefix", "t", "--non-interactive");
		bd("config", "set", "status.custom", "shipped:done,hold:frozen,review:wip");
		load([
			row("t-epic", { issue_type: "epic" }),
			row("t-open", under("t-open", "t-epic")),
			closed("t-done1", OLD, under("t-done1", "t-epic")),
			closed("t-done2", OLD, under("t-done2", "t-epic")),
			closed("t-old"),
			closed("t-gone-parent"),
			row("t-orphan", under("t-orphan", "t-gone-parent")),
			row("t-hold", { status: "hold" }),
			row("t-pinned", { status: "pinned" }),
			row("t-review", { status: "review" }),
			row("t-shipped", { status: "shipped" }),
		]);
		bd("close", bd("create", "Just closed", "--id", "t-fresh", "--silent"));
	});
	after(() => rmSync(folder, { recursive: true, force: true }));

	/** A look and what follows it. */
	const readAll = async (had?: Listed) => listIssues(env, folder, context, had);

	it("reads what isn't done, what was closed lately, the closed parents, and how many children an epic has", async () => {
		const read = await readAll();
		const ids = read.issues.map((issue) => issue.id);
		assert.deepEqual(ids, [
			"t-epic",
			"t-fresh",
			"t-gone-parent",
			"t-hold",
			"t-open",
			"t-orphan",
			"t-pinned",
			"t-review",
		]);
		const by = new Map(read.issues.map((issue) => [issue.id, issue]));
		assert.equal(by.get("t-epic")?.childCount, 3);
		assert.equal(by.get("t-gone-parent")?.category, "done");
		assert.equal(by.get("t-hold")?.category, "frozen");
	});

	it("reads again only what a change can have touched, and drops what left", async () => {
		const first = await readAll();
		bd("close", "t-open");
		const second = await readAll(first);
		assert.equal(second.issues.find((issue) => issue.id === "t-open")?.category, "done");
		bd("delete", "t-fresh", "--force");
		const third = await readAll(second);
		assert.equal(
			third.issues.find((issue) => issue.id === "t-fresh"),
			undefined,
		);
		bd("reopen", "t-open");
		const fourth = await readAll(third);
		assert.equal(fourth.issues.find((issue) => issue.id === "t-open")?.category, "active");
	});

	/** Every page of `page`, checked to be bounded. */
	const walk = async (page: (after?: string) => Promise<{ issues: Issue[]; next?: string; total?: number }>) => {
		const ids: string[] = [];
		let pages = 0;
		let total: number | undefined;
		let after: string | undefined;
		do {
			const read = await page(after);
			assert.ok(read.issues.length <= 100, `${read.issues.length} on one page`);
			ids.push(...read.issues.map((issue) => issue.id));
			total ??= read.total;
			after = read.next;
			assert.ok(++pages < 20, "pages that end");
		} while (after !== undefined);
		assert.equal(new Set(ids).size, ids.length, "none twice");
		return { ids, pages, total };
	};
	const ANY = { type: "", priority: "", label: "", assignee: "" };
	const BULK = "2023-06-01T12:00:00Z";
	const bulk = Array.from({ length: 230 }, (_, at) => `t-bulk${String(at).padStart(3, "0")}`);

	it("pages history newest first, through many closed at one instant, and counts it", async () => {
		const { statuses } = await listIssues(env, folder, context);
		load([
			...bulk.map((id, at) => closed(id, BULK, { labels: at < 120 ? ["bulk"] : [] })),
			closed("t-ancient", "2020-01-01T00:00:00Z", { description: "the heron", labels: ["bulk"] }),
		]);
		const history = (filter: Partial<typeof ANY> & { parent?: string }) =>
			walk((after) => closedIssues(env, folder, { ...ANY, ...filter }, after, statuses, context));
		const all = await history({});
		// The store's done issues: the bulk, the ancient one, two under the epic, t-old, t-gone-parent and t-shipped.
		assert.equal(all.ids.length, 236);
		assert.equal(all.total, 236);
		assert.ok(all.ids.indexOf("t-ancient") > all.ids.indexOf("t-bulk000"), "the oldest last of the closed");
		assert.ok(all.ids.includes("t-shipped"), "a status of the project's own that counts as done");
		assert.equal(all.ids.includes("t-open"), false);
		const labelled = await history({ label: "bulk" });
		assert.deepEqual([labelled.ids.length, labelled.total], [121, 121]);
		assert.deepEqual((await history({ parent: "t-epic" })).ids.sort(), ["t-done1", "t-done2"]);
	});

	it("goes on past an instant with more issues than a command can name, whatever the length of their ids", async () => {
		const many = Array.from({ length: 1_000 }, (_, at) => `t-${"long".repeat(35)}${String(at).padStart(4, "0")}`);
		const at = "2022-06-01T12:00:00Z";
		load([
			...many.map((id) => closed(id, at, { title: "Crowded", created_at: at, labels: ["crowd"] })),
			closed("t-before", "2021-01-01T00:00:00Z", {
				title: "Crowded",
				created_at: "2021-01-01T00:00:00Z",
				labels: ["crowd"],
			}),
		]);
		const { statuses } = await listIssues(env, folder, context);
		const fitting = async (page: ReturnType<typeof findIssues>) => {
			const read = await page;
			assert.ok((read.next ?? "").length <= 100_000, `a cursor of ${read.next?.length} characters`);
			return read;
		};
		for (const { ids } of [
			await walk((after) =>
				fitting(closedIssues(env, folder, { ...ANY, label: "crowd" }, after, statuses, context)),
			),
			await walk((after) => fitting(findIssues(env, folder, ["crowded"], context, after))),
		]) {
			assert.ok(ids.length > 500, `${ids.length} reached`);
			assert.equal(ids.at(-1), "t-before");
		}
	});

	it("finds words in old closed issues too, in bounded pages", async () => {
		const found = (words: string[]) => walk((after) => findIssues(env, folder, words, context, after));
		assert.deepEqual((await found(["HERON"])).ids, ["t-ancient"]);
		const titles = await found(["title", "bulk"]);
		assert.equal(titles.pages, 3);
		assert.deepEqual(titles.ids.sort(), bulk);
		assert.deepEqual((await found(["t-anci"])).ids, ["t-ancient"], "by the start of its id");
	});

	it("reads what an issue relates to, both ways and up, done ones too, and none for one that is gone", async () => {
		bd("dep", "add", "t-done1", "t-ancient", "--type", "duplicates");
		const { statuses } = await listIssues(env, folder, context);
		const related = async (id: string) => {
			const read = await relatedOf(env, folder, id, statuses, context);
			return [read.issues.map((issue) => issue.id).sort(), read.partial];
		};
		assert.deepEqual(await related("t-ancient"), [["t-ancient", "t-done1", "t-epic"], false]);
		assert.deepEqual(await related("t-epic"), [["t-done1", "t-done2", "t-epic", "t-open"], false]);
		assert.deepEqual(await related("t-nothere"), [[], false]);
	});
});
