// What a pane reads on demand (an old closed issue, its relations, history, a search) follows changes: real panes over
// real `bd`. Runs with PI_ROAM_BROWSER_TESTS=1 and CHROMIUM_BIN, where bd is installed.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, type OpenedPage, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { copyPlugin, projectPath } from "./perf/pane.ts";

const skip = BROWSER_SKIP || (spawnSync("bd", ["version"]).status === 0 ? false : "bd is not installed");
const options = { skip, timeout: 240_000 };
const root = mkdtempSync(join(tmpdir(), "pi-beads-demand-"));
const PATH = process.env.PATH;
const log = join(root, "bd.log");
/** While it is there, the pane is told of a database without files to watch, as one a server keeps. */
const served = join(root, "served");
/** The server's commands that hold these words fail; none where it is empty. */
const failing = join(root, "failing");

let bdPath: string;
let page: OpenedPage;
before(async () => {
	if (skip) return;
	bdPath = execFileSync("sh", ["-c", "command -v bd"], { encoding: "utf8" }).trim();
	writeFileSync(log, "");
	writeFileSync(failing, "");
	mkdirSync(join(root, "bin"));
	// Only the server's commands go through this one.
	writeFileSync(
		join(root, "bin", "bd"),
		`#!/bin/sh
echo "$*" >> "${log}"
failing=$(cat "${failing}")
case "$*" in
*" where "*) [ -e "${served}" ] && echo '{"database_path":"${root}/nowhere"}' && exit 0;;
esac
case "$failing/$*" in
/*) ;;
*/*"$failing"*) echo "bd is broken" >&2; exit 1;;
esac
exec "${bdPath}" "$@"
`,
		{ mode: 0o755 },
	);
	const plugin = join(root, "plugin");
	mkdirSync(plugin);
	copyPlugin(plugin);
	process.env.PATH = `${join(root, "bin")}:${PATH}`;
	page = await openPage({ plugins: [plugin], as: owner, viewport: DESKTOP }, context);
});
after(async () => {
	process.env.PATH = PATH;
	await page?.close(context);
	rmSync(root, { recursive: true, force: true });
});

const OLD = "2020-01-01T00:00:00Z";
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
const closed = (id: string, more: object = {}) => row(id, { status: "closed", closed_at: OLD, ...more });
const under = (id: string, parent: string) => ({
	dependencies: [{ issue_id: id, depends_on_id: parent, type: "parent-child", created_at: OLD }],
});

/** A project with `rows`: `bd` there, and the pane's address. */
async function project(rows: readonly object[]) {
	const folder = mkdtempSync(join(root, "project-"));
	const bd = (...args: string[]) =>
		execFileSync(bdPath, args, { cwd: folder, encoding: "utf8", stdio: "pipe", timeout: 30_000 }).trim();
	execFileSync("git", ["init", "-q"], { cwd: folder });
	bd("init", "--prefix", "t", "--non-interactive", "--stealth", "--skip-agents", "--skip-hooks");
	const input = `${rows.map((each) => JSON.stringify(each)).join("\n")}\n`;
	execFileSync(bdPath, ["import", "-"], { cwd: folder, input, stdio: "pipe", timeout: 30_000 });
	const path = await projectPath(page, folder, "");
	return { bd, open: (at: string) => page.open(path.replace("?", `${at}?`)) };
}

const js = <T>(code: string) => page.browser.evaluate<T>(code);
/** Waits for `code` in the page; past the deadline it says what the pane showed. */
async function until(what: string, code: string, ms = 20_000) {
	const end = Date.now() + ms;
	while (!(await js<boolean>(`Boolean(${code})`))) {
		if (Date.now() > end) {
			const saw = await js(`document.querySelector("[data-beads-pane]")?.innerText.slice(0, 1500)`);
			assert.fail(`${what}: not within ${ms} ms. The pane showed: ${JSON.stringify(saw)}`);
		}
		await sleep(50);
	}
}
const DETAIL = `document.querySelector("[data-beads-detail]")`;
const says = (words: string) => `${DETAIL}?.innerText.includes(${JSON.stringify(words)})`;
const there = (selector: string) => `document.querySelector(${JSON.stringify(selector)}) !== null`;
const choose = (view: string) =>
	js(`(() => { const select = document.querySelector("[data-beads-view]");
		Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, ${JSON.stringify(view)});
		select.dispatchEvent(new Event("change", { bubbles: true })); })()`);
/** What the server asked bd since `from`. */
const askedSince = (from: number) => readFileSync(log, "utf8").slice(from).split("\n").filter(Boolean);

it("shows new comments and edits of an old closed issue, from outside and one's own", options, async () => {
	const { bd, open } = await project([row("t-open"), closed("t-old", { description: "As it was" })]);
	await open("/t-old");
	await until("the old issue", says("As it was"));
	await until("its row", says("Title t-old"));
	bd("comment", "t-old", "Said outside");
	await until("a comment from outside", says("Said outside"));
	bd("update", "t-old", "--description", "As it is");
	await until("an edit from outside", says("As it is"));
	await page.browser.click("[data-beads-detail] [data-beads-more]");
	await page.browser.click('[data-beads-detail] [data-beads-act="comment"]');
	await page.browser.type("[data-beads-detail] textarea", "Said here");
	await page.browser.click("[data-beads-detail] [data-beads-send]");
	await until("one's own comment", `document.querySelector("[data-beads-comments]")?.innerText.includes("Said here")`);
	assert.deepEqual(page.browser.errors, []);
});

it("shows relations an old closed issue holds to the shown one as they come and go", options, async () => {
	const { bd, open } = await project([row("t-shown"), closed("t-old"), closed("t-other")]);
	const outside = `${there('[data-beads-detail] [aria-label="Found on the way"] [data-beads-issue="t-old"]')}`;
	const own = there('[data-beads-detail] [aria-label="Blocks"] [data-beads-issue="t-other"]');
	await open("/t-shown");
	await until("the issue", says("Title t-shown"));
	await until("the form", there("[data-beads-relate]"));
	bd("dep", "add", "t-old", "t-shown", "--type", "discovered-from");
	await until("a relation from outside", outside);
	bd("dep", "remove", "t-old", "t-shown");
	await until("that relation gone", `!${outside}`);
	await page.browser.click("[data-beads-relate]");
	await js(`(() => { const select = document.querySelector("[data-beads-relating] select");
		Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, "blocks");
		select.dispatchEvent(new Event("change", { bubbles: true })); })()`);
	await page.browser.type("[data-beads-relating] input", "t-other");
	await until("the other one found", there('[data-beads-found="t-other"]'));
	await page.browser.click('[data-beads-found="t-other"] button');
	await until("one's own relation", own);
	await page.browser.click('[data-beads-unrelate="t-other"]');
	await until("one's own relation gone", `!${own}`);
	assert.deepEqual(page.browser.errors, []);
});

it("drops closed issues deleted or renamed outside, whatever read them", options, async () => {
	const { bd, open } = await project([
		row("t-top"),
		closed("t-gone", under("t-gone", "t-top")),
		closed("t-kept", under("t-kept", "t-top")),
	]);
	const count = `document.querySelector("[data-beads-count]")?.dataset.beadsCount`;
	await open("/all");
	await until("the tree", there('[data-beads-row="t-top"]'));
	await choose("closed");
	await until("the history", `${count} === "2"`);
	// Nothing asks for history in the open view, so nothing reads it again. The pane heard its first signal by then.
	await sleep(4_000);
	await choose("open");
	await until(
		"progress with what was read",
		`document.querySelector('[data-beads-row="t-top"]').innerText.includes("2/2")`,
	);
	bd("delete", "t-gone", "--force");
	bd("update", "t-kept", "--title", "Another title");
	await until("progress without it", `!document.querySelector('[data-beads-row="t-top"]').innerText.includes("2/2")`);
	await page.browser.click('[data-beads-row="t-top"] [data-beads-issue]');
	await until("the renamed child", says("Another title"));
	assert.equal(await js(says("Title t-gone")), false, "a deleted child");
	await page.browser.back();
	await choose("all");
	await until("all without it", `${count} === "2"`);
	assert.deepEqual(page.browser.errors, []);
});

it("asks again after a failure, by itself", options, async () => {
	const { open } = await project([row("t-open"), closed("t-old", { description: "about the pelican" })]);
	const heals = async (what: string, words: string, act: () => Promise<unknown>, code: string) => {
		writeFileSync(failing, words);
		try {
			await act();
			await until(
				`${what} failing`,
				`document.querySelector("[data-beads-pane]")?.innerText.includes("bd is broken")`,
			);
		} finally {
			writeFileSync(failing, "");
		}
		await until(what, code, 25_000);
	};
	await heals("the relations", "show t-old --json", () => open("/t-old"), says("Title t-old"));
	await open("/all");
	await until("the tree", there('[data-beads-row="t-open"]'));
	await heals("the history", "--sort closed", () => choose("closed"), there('[data-beads-row="t-old"]'));
	const search = () => page.browser.type("[data-beads-search]", "pelican");
	await heals(
		"the search",
		"pelican",
		search,
		`${there('[data-beads-row="t-old"]')} && !document.querySelector("[data-beads-pane]")?.innerText.includes("broken")`,
	);
});

it("offers the list's issues for @ while the search of history fails", options, async () => {
	const { open } = await project([row("t-open", { title: "Buy stamps" }), closed("t-old", { title: "Old stamps" })]);
	await open("");
	await until("the list", there("[data-beads-pane] [data-beads-issue]"));
	const offered = (words: string) =>
		`[...document.querySelectorAll('[role="option"]')].some((each) => each.textContent.includes("${words}"))`;
	writeFileSync(failing, "stamps");
	try {
		await page.browser.click('[contenteditable="true"]');
		await page.browser.type('[contenteditable="true"]', "@stamps");
		await until("the open issue offered", offered("Buy stamps"));
	} finally {
		writeFileSync(failing, "");
	}
});

it("follows changes of a database without files to watch", options, async () => {
	const { bd, open } = await project([row("t-open"), closed("t-old")]);
	writeFileSync(served, "");
	try {
		await open("/t-old");
		await until("the old issue", says("Title t-old"));
		bd("comment", "t-old", "Said outside");
		await until("a comment from outside", says("Said outside"), 40_000);
	} finally {
		rmSync(served);
	}
});

it("asks bd nothing more while history and a search are open, and nothing for a page left", options, async () => {
	const { bd, open } = await project([row("t-open"), closed("t-old", { description: "about the pelican" })]);
	const idle = async (what: string) => {
		await sleep(4_000);
		const from = statSync(log).size;
		await sleep(20_000);
		const asked = askedSince(from);
		assert.ok(asked.length <= 2 && asked.every((each) => /vc status/.test(each)), `${what}: ${asked.join("\n")}`);
	};
	await open("/all");
	await until("the tree", there('[data-beads-row="t-open"]'));
	await choose("closed");
	await until("the history", there('[data-beads-row="t-old"]'));
	await idle("history open");
	await page.browser.type("[data-beads-search]", "pelican");
	await until(
		"the match",
		`${there('[data-beads-row="t-old"]')} && document.querySelector("[data-beads-search]").value === "pelican"`,
	);
	await idle("a search open");

	// Left for the Now page: a change is looked at, and the search isn't read again until it shows.
	await page.browser.click("[data-beads-back]");
	const from = statSync(log).size;
	bd("update", "t-old", "--title", "Another title");
	const end = Date.now() + 15_000;
	while (!askedSince(from).some((each) => /list --status/.test(each))) {
		assert.ok(Date.now() < end, `no look within 15 s: ${askedSince(from).join("\n")}`);
		await sleep(50);
	}
	await sleep(4_000);
	assert.deepEqual(
		askedSince(from).filter((each) => /pelican/.test(each)),
		[],
	);
	await page.browser.click("[data-beads-all-open]");
	await until(
		"the renamed match",
		`document.querySelector('[data-beads-row="t-old"]')?.innerText.includes("Another title")`,
	);
	assert.deepEqual(page.browser.errors, []);
});
