// How often a pane reads: what it asks while somebody writes all the time, on Refresh, out of sight and as one types. A
// real browser with controlled answers. Runs with PI_ROAM_BROWSER_TESTS=1 and CHROMIUM_BIN; needs no bd.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, type OpenedPage, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { copyPlugin, projectPath } from "./perf/pane.ts";

const options = { skip: BROWSER_SKIP, timeout: 120_000 };

/** Each read takes its time and leaves in `window.calls` what it was; while `window.writing`, every signal is new. */
const CONTROLLED = `
const issueOf = (id, more) => ({
	id, title: "Title " + id, status: "open", category: "active", priority: 2, type: "task", assignee: "", parent: null,
	blockers: [], links: [], labels: [], human: false, ready: false, gate: null, created: "", updated: "", started: "",
	closed: "", due: "", comments: 0, childCount: 0, ...more,
});
const OLD = issueOf("t-old", { status: "closed", category: "done", closed: "2020-01-01T00:00:00Z" });
const taking = (name, ms, answer) => async (args) => {
	const call = { name, words: args.words, from: performance.now(), to: Number.POSITIVE_INFINITY };
	(window.calls ??= []).push(call);
	await new Promise((resolve) => setTimeout(resolve, ms));
	call.to = performance.now();
	return answer;
};
const controlled = {
	list: taking("list", 200, { kind: "issues", version: "1", issues: [issueOf("t-open")] }),
	history: taking("history", 300, { issues: [OLD], total: 1 }),
	find: taking("find", 300, { issues: [OLD] }),
	related: taking("related", 300, { issues: [], partial: false }),
	show: taking("show", 100, {
		description: "Its words", acceptance: "", design: "", notes: "", closeReason: "", comments: [],
		due: "", estimate: "", spec: "", external: "", whole: true,
	}),
	changed: async () => ({ signal: window.writing ? String(Math.random()) : "still" }),
	me: async () => ({ name: "Ann", mayChange: true }),
	askRemote: async () => {},
	views: async () => [],
};
`;

let plugin: string;
let folder: string;
let page: OpenedPage;
let path: string;
before(async () => {
	if (BROWSER_SKIP) return;
	plugin = mkdtempSync(join(tmpdir(), "pi-beads-plugin-"));
	folder = mkdtempSync(join(tmpdir(), "pi-beads-steady-"));
	copyPlugin(plugin);
	const pane = join(plugin, "beads-pane.tsx");
	const source = readFileSync(pane, "utf8");
	const seam = "beads={hold.held.plain}";
	assert.ok(source.includes(seam), "the pane's RPC seam");
	writeFileSync(pane, `${source.replace(seam, "beads={controlled}")}${CONTROLLED}`);
	page = await openPage({ plugins: [plugin], as: owner, viewport: DESKTOP }, context);
	path = await projectPath(page, folder, "");
});
after(async () => {
	if (BROWSER_SKIP) return;
	await page?.close(context);
	rmSync(plugin, { recursive: true, force: true });
	rmSync(folder, { recursive: true, force: true });
});

type Call = { readonly name: string; readonly words?: string; readonly from: number; readonly to: number };
const js = <T>(code: string) => page.browser.evaluate<T>(code);
async function until(what: string, code: string) {
	const end = Date.now() + 15_000;
	while (!(await js<boolean>(`Boolean(${code})`))) {
		if (Date.now() > end) {
			const saw = await js(
				`[(window.calls ?? []).map((each) => each.name).join(" "), document.querySelector("[data-beads-pane]")?.innerText.slice(0, 600)]`,
			);
			assert.fail(`${what}: not within 15 s. Asked and shown: ${JSON.stringify(saw)}`);
		}
		await sleep(30);
	}
}
/** Opens the pane at `at` and waits until it asks no more. */
async function open(at: string) {
	await page.open(path.replace("?", `${at}?`));
	await until("the list", `document.querySelector("[data-beads-issue], [data-beads-detail] h2") !== null`);
	await sleep(3_000);
}
/** What is asked in the next `ms`. */
async function during(ms: number): Promise<Call[]> {
	await js("window.calls = []");
	await sleep(ms);
	return js<Call[]>("window.calls.filter((each) => each.to < Infinity)");
}
const choose = (view: string) =>
	js(`(() => { const select = document.querySelector("[data-beads-view]");
		Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, ${JSON.stringify(view)});
		select.dispatchEvent(new Event("change", { bubbles: true })); })()`);
const names = (calls: readonly Call[]) => [...new Set(calls.map((each) => each.name))].sort();

/**
 * Each of `calls` comes about as long after the one before as that took. A look rests only after the look before: what
 * people wait for goes before the reads that follow it.
 */
function rests(calls: readonly Call[]) {
	const said = calls.map(({ name, from, to }) => `${name} ${Math.round(from)}-${Math.round(to)}`).join(", ");
	for (const [at, call] of calls.entries()) {
		const before = calls.slice(0, at);
		const last = call.name === "list" ? before.findLast((each) => each.name === "list") : before.at(-1);
		if (last !== undefined) assert.ok(call.from - last.to >= 0.8 * (last.to - last.from), `back to back: ${said}`);
	}
}

it("rests between its reads while somebody writes all the time, and reads only what shows", options, async () => {
	await open("/all");
	await choose("closed");
	await until("history", `document.querySelector('[data-beads-row="t-old"]') !== null`);
	await sleep(2_000);
	assert.deepEqual(await during(5_000), [], "nobody writes");

	await js("window.writing = true");
	await sleep(1_500);
	const listed = await during(6_000);
	assert.ok(listed.filter((each) => each.name === "history").length >= 2, `history follows: ${names(listed)}`);
	rests(listed);

	// Left for an issue: the history that no longer shows isn't read.
	await page.browser.click('[data-beads-row="t-old"] [data-beads-issue]');
	await sleep(2_000);
	const alone = await during(6_000);
	assert.deepEqual(names(alone), ["list", "related", "show"]);
	rests(alone);

	// Out of sight: nothing.
	const see = (state: string) =>
		js(`(Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "${state}" }),
			document.dispatchEvent(new Event("visibilitychange")))`);
	await see("hidden");
	await sleep(1_500);
	assert.deepEqual(names(await during(4_000)), []);
	await see("visible");
	await until("what shows again", `window.calls.some((each) => each.name === "related")`);
	assert.deepEqual(page.browser.errors, []);
});

it("says that closed issues load, not that it looks in texts", options, async () => {
	await open("/all");
	await choose("closed");
	await until(
		"the words",
		`document.querySelector("output[data-beads-count]").innerText.includes("loading closed issues")`,
	);
	assert.doesNotMatch(await page.browser.text("[data-beads-all]"), /looking in texts/);
});

it("reads everything that shows again after Refresh", options, async () => {
	await open("/all");
	await choose("closed");
	await until("history", `document.querySelector('[data-beads-row="t-old"]') !== null`);
	await page.browser.click("[data-beads-back]");
	await page.browser.click('[aria-label="Refresh"]');
	await sleep(1_500);
	await js("window.calls = []");
	await page.browser.click("[data-beads-all-open]");
	await until("history read again", `window.calls.some((each) => each.name === "history")`);
});

it("asks for issues to relate to once the words stand still", options, async () => {
	await open("/t-open");
	await page.browser.click("[data-beads-relate]");
	await js("window.calls = []");
	for (const letter of "pelican") {
		await js(`(document.querySelector("[data-beads-relating] input").focus(),
			document.execCommand("insertText", false, "${letter}"))`);
		await sleep(60);
	}
	await until("the search", `window.calls.some((each) => each.name === "find" && each.words === "pelican")`);
	assert.deepEqual(await js(`window.calls.flatMap((each) => each.words ?? [])`), ["pelican"]);
});
