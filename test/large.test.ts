// The pane over more issues than a page can hold, in a real browser with controlled answers: what is in the page stays
// bounded, and everything is still reached. Runs with PI_ROAM_BROWSER_TESTS=1 and CHROMIUM_BIN; needs no bd.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, type OpenedPage, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { parseList } from "../parse.ts";
import { copyPlugin, projectPath } from "./perf/pane.ts";

const options = { skip: BROWSER_SKIP, timeout: 120_000 };
/** The most rows the page may hold (`domRows` in `test/perf/budgets.ts`). */
const MOST = 200;

/** Each list read waits in `window.asked` for the test's answer; a new `window.signal` makes the pane read again. */
const CONTROLLED = `
const controlled = {
	list: () => new Promise((resolve, reject) => { window.asked = { resolve, reject }; }),
	me: async () => undefined,
	changed: async () => ({ signal: window.signal ?? "" }),
	askRemote: async () => {},
	views: async () => [],
	find: async () => ({ issues: [] }),
	history: async ({ cursor = "0" }) => {
		if (window.failing) throw Error("bd is busy");
		const all = window.doneIssues ?? [];
		const end = Number(cursor) + 100;
		return {
			issues: all.slice(Number(cursor), end),
			...(cursor === "0" ? { total: all.length } : {}),
			...(end < all.length ? { next: String(end) } : {}),
		};
	},
	related: async ({ id }) => ({
		issues: (window.doneIssues ?? []).filter((issue) => issue.id === id),
		partial: window.doneIssues !== undefined,
	}),
	show: async () => ({
		description: "Its words", acceptance: "", design: "", notes: "", closeReason: "", comments: [],
		due: "", estimate: "", spec: "", external: "", whole: true,
	}),
};
`;

let plugin: string;
let folder: string;
let page: OpenedPage;
let path: string;
before(async () => {
	if (BROWSER_SKIP) return;
	plugin = mkdtempSync(join(tmpdir(), "pi-beads-plugin-"));
	folder = mkdtempSync(join(tmpdir(), "pi-beads-large-"));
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

type Row = { readonly id: string; readonly parent?: string; readonly [field: string]: unknown };
const TIME = "2024-01-01T00:00:00Z";
const idOf = (at: number) => `t-${String(at).padStart(4, "0")}`;
/** `count` issues from `t-0001` on, each with what `more` says of it. */
const issues = (count: number, more: (at: number) => object = () => ({})): Row[] =>
	Array.from({ length: count }, (_, at) => ({ id: idOf(at + 1), title: `Issue ${at + 1}`, ...more(at + 1) }));
/** One parent, `t-0000`, over `count` issues. */
const wide = (count: number): Row[] => [
	{ id: idOf(0), title: "The parent" },
	...issues(count, () => ({ parent: idOf(0) })),
];

function answerOf(rows: readonly Row[], version: string, ready = false) {
	const data = rows.map(({ parent, ...row }) => ({
		status: "open",
		priority: 2,
		issue_type: "task",
		created_at: TIME,
		updated_at: TIME,
		dependencies:
			parent === undefined
				? []
				: [{ issue_id: row.id, depends_on_id: parent, type: "parent-child", created_at: TIME }],
		...row,
	}));
	const list = parseList(JSON.stringify(data), {
		categories: new Map([
			["closed", "done"],
			["in_progress", "wip"],
		]),
		ready: new Set(ready ? rows.map((row) => row.id) : []),
		blockers: new Map(),
	});
	return JSON.stringify({ kind: "issues", version, issues: list.issues });
}

const js = <T>(code: string) => page.browser.evaluate<T>(code);
/** Waits for `code` in the page; past the deadline it says what `seen` was. */
async function until(code: string, seen = `document.querySelector("[data-beads-pane]")?.innerText.slice(0, 600)`) {
	const end = Date.now() + 10_000;
	while (!(await js<boolean>(`Boolean(${code})`))) {
		if (Date.now() > end) assert.fail(`Not within 10 s: ${code}\nSaw: ${JSON.stringify(await js(seen))}`);
		await new Promise((resolve) => setTimeout(resolve, 30));
	}
}
const answer = async (body: string) => {
	await until("window.asked");
	await js(`(() => { const { resolve } = window.asked; window.asked = undefined; resolve(${body}); })()`);
};
/** Opens a page of the pane and answers its first read. */
async function open(view: "" | "/all", body: string) {
	await page.open(path.replace("?", `${view}?`));
	await answer(body);
	await until(`document.querySelector("[data-beads-issue]")`);
	// The chat takes the focus once, as it comes.
	await until(
		`document.activeElement?.matches("[contenteditable]")`,
		`document.activeElement?.outerHTML.slice(0, 200)`,
	);
}

const row = (id: string) => `[data-beads-row="${id}"]`;
const shown = (selector: string) => `(() => {
	const each = document.querySelector(${JSON.stringify(selector)});
	if (each === null) return false;
	const { x, y, width, height } = each.getBoundingClientRect();
	return each.contains(document.elementFromPoint(x + width / 2, y + height / 2));
})()`;
const ROWS = `document.querySelectorAll("[data-beads-pane] [data-beads-issue]").length`;
const bounded = async (when: string) => {
	const count = await js<number>(ROWS);
	assert.ok(count > 5 && count <= MOST, `${count} issues in the page ${when}`);
};
/** What the pane scrolls: the list or the issue that shows. */
const SCROLLER = `[...document.querySelectorAll("[data-beads-scroll]")].find((each) => each.checkVisibility())`;
const scroll = (to: string) => js(`(() => { const each = ${SCROLLER}; each.scrollTop = ${to}; })()`);
const press = (key: string, times = 1) =>
	js(`(async () => { for (let i = 0; i < ${times}; i++) {
		await undefined; // As between two real presses, however fast.
		const at = document.activeElement?.closest("[data-beads-pane]") ? document.activeElement : document.querySelector("[data-beads-pane]");
		at.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true }));
	} })()`);
const FOCUSED = `document.activeElement?.closest("[data-beads-issue]")?.dataset.beadsIssue`;

it(
	"scrolls through a wide tree past 5,000 with few rows in the page, each saying where it stands",
	options,
	async () => {
		await open("/all", answerOf(wide(5_500), "1"));
		assert.equal(await js(`document.querySelectorAll("[data-beads-row]").length`), 1, "closed at first");
		await page.browser.click(`${row(idOf(0))} [aria-expanded]`);
		await until(shown(row(idOf(1))));
		await bounded("at the top");
		await scroll("each.scrollHeight / 2");
		await until(`(() => { const all = [...document.querySelectorAll("[data-beads-row]")]; return all.some((each) => {
		const at = Number(each.ariaPosInSet); return at > 2_000 && at < 3_500 && each.checkVisibility(); }); })()`);
		await bounded("in the middle");
		await scroll("each.scrollHeight");
		await until(shown(row(idOf(5_500))));
		await bounded("at the end");
		const said =
			await js(`(() => { const each = document.querySelector('${row(idOf(5_500))}').closest("[role=treeitem]");
		return [each.ariaLevel, each.ariaPosInSet, each.ariaSetSize, each.closest("[role=tree]") !== null]; })()`);
		assert.deepEqual(said, ["2", "5500", "5500", true]);
		await scroll("0");
		await until(shown(row(idOf(0))));
		await page.browser.click(`${row(idOf(0))} [aria-expanded=true]`);
		await until(`document.querySelectorAll("[data-beads-row]").length === 1`);
		// The same by keys.
		await js(`document.querySelector('${row(idOf(0))} [data-beads-issue]').focus()`);
		await press("ArrowRight");
		await until(shown(row(idOf(1))));
		await press("ArrowLeft");
		await until(`document.querySelectorAll("[data-beads-row]").length === 1`);
		assert.deepEqual(page.browser.errors, []);
	},
);

it("moves by keys to every row, and Back returns to the row, the focus and the search", options, async () => {
	await open("/all", answerOf(issues(5_200), "1"));
	// Faster than the page paints: all in one go, far past the rows it holds.
	await press("j", 150);
	await until(`${FOCUSED} === "${idOf(150)}"`, FOCUSED);
	await until(shown(row(idOf(150))));
	await bounded("after 150 steps");
	// Scrolled away from, the row used last is still the one the next key starts at.
	await scroll("each.scrollHeight / 2");
	await until(`document.querySelectorAll("[data-beads-row]").length > 5 && !${shown(row(idOf(150)))}`);
	await press("j");
	await until(`${FOCUSED} === "${idOf(151)}"`, FOCUSED);
	await until(shown(row(idOf(151))));
	// From nowhere, backwards: the last one.
	await js(`document.querySelector("[data-beads-pane]").focus()`);
	await press("k");
	await until(`${FOCUSED} === "${idOf(5_200)}"`, FOCUSED);
	await until(shown(row(idOf(5_200))));
	await press("k", 60);
	await until(shown(row(idOf(5_140))));

	const at = await js<number>(`${SCROLLER}.scrollTop`);
	await page.browser.click(`${row(idOf(5_140))} [data-beads-issue]`);
	await until(`document.querySelector('[data-beads-detail="${idOf(5_140)}"]')`);
	await page.browser.back();
	await until(shown(row(idOf(5_140))));
	assert.equal(await js(`${SCROLLER}.scrollTop`), at);
	await until(`${FOCUSED} === "${idOf(5_140)}"`, FOCUSED);

	// A search is there after Back as well, and Escape is Back. 201 of the numbers have a 51 in them.
	await page.browser.type("[data-beads-search]", "issue 51");
	await until(`document.querySelector("[data-beads-count]").dataset.beadsCount === "201"`);
	await bounded("in a broad search");
	await js(`document.querySelector("[data-beads-pane]").focus()`);
	await press("j", 60);
	const id = await js<string>(FOCUSED);
	await page.browser.click(`${row(id)} [data-beads-issue]`);
	await until(`document.querySelector('[data-beads-detail="${id}"]')`);
	await press("Escape");
	await until(shown(row(id)));
	await until(`${FOCUSED} === "${id}"`, FOCUSED);
	assert.equal(await js(`document.querySelector("[data-beads-search]").value`), "issue 51");
	assert.deepEqual(page.browser.errors, []);
});

const choose = (view: string) =>
	js(`(() => { const select = document.querySelector("[data-beads-view]");
		Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, ${JSON.stringify(view)});
		select.dispatchEvent(new Event("change", { bubbles: true })); })()`);

/** Has the pane read again, as after a change, and waits for the read to be asked. */
async function readAgain() {
	await js(`window.signal = String(Math.random())`);
	await until("window.asked", "window.signal");
}

it(
	"keeps the rows, the place and what is open while a read is slow, after it failed, and as it changes them",
	options,
	async () => {
		await open("/all", answerOf(wide(5_200), "1"));
		await page.browser.click(`${row(idOf(0))} [aria-expanded]`);
		await until(shown(row(idOf(1))));
		await scroll("each.scrollHeight / 2");
		await until(`!${shown(row(idOf(1)))} && document.querySelectorAll("[data-beads-row]").length > 5`);
		// The topmost row that shows; none in the moment between a scroll and the frame that follows it.
		const TOP = `(() => { const { top, bottom } = ${SCROLLER}.getBoundingClientRect();
		return [...document.querySelectorAll("[data-beads-row]")].find((each) => {
			const at = each.getBoundingClientRect().top; return at >= top && at < bottom; })?.dataset.beadsRow; })()`;
		await until(TOP);
		const top = await js<string>(TOP);
		assert.notEqual(top, idOf(0));

		await readAgain();
		assert.equal(await js(TOP), top, "while the read is slow");
		await scroll("each.scrollTop + 4000");
		await until(`![undefined, "${top}"].includes(${TOP})`, TOP);
		await bounded("while the read is slow");
		const lower = await js<string>(TOP);
		await js(`(() => { const { reject } = window.asked; window.asked = undefined; reject(Error("bd is busy")); })()`);
		await until(`/bd is busy/.test(document.querySelector("[data-beads-pane]").innerText)`);
		assert.equal(await js(TOP), lower, "after the read failed");

		// The next one answers: two are gone from the end, one is new and in progress, so it leads.
		await readAgain();
		const fresh = { id: "t-new", title: "Fresh", parent: idOf(0), status: "in_progress" };
		await answer(answerOf([...wide(5_198), fresh], "2"));
		await until(`document.querySelector('${row(idOf(0))}').innerText.includes("0/5199")`);
		assert.doesNotMatch(await page.browser.text("[data-beads-pane]"), /bd is busy/);
		await bounded("after a change");
		await scroll("each.scrollHeight");
		await until(shown(row(idOf(5_198))));

		// A row far down is dragged into a message like any other.
		const text = await js(`(() => {
		const data = new DataTransfer();
		document.querySelector('${row(idOf(5_198))} [data-beads-issue]').dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: data }));
		return data.getData("text/plain");
	})()`);
		assert.match(String(text), /t-5198/);
		assert.deepEqual(page.browser.errors, []);
	},
);

it("holds few rows of a wide issue shown alone, a long view, and a Now page with much on it", options, async () => {
	await open(
		"",
		answerOf(
			issues(5_200, (at) => ({ status: "in_progress", labels: at > 600 ? ["human"] : [] })),
			"1",
		),
	);
	await bounded("on the Now page");
	const END = `document.querySelector('[data-beads-working="${idOf(600)}"]')`;
	await js(`document.querySelector("[data-beads-in-progress]").scrollIntoView({ block: "end" })`);
	await until(END);
	await bounded("at the end of the Now page");

	await open("/all", answerOf(wide(5_200), "1", true));
	await page.browser.click(`${row(idOf(0))} [data-beads-issue]`);
	await until(`document.querySelector('[data-beads-detail] [aria-label="Children"] [data-beads-issue]')`);
	await bounded("in the shown issue");
	await js(`document.querySelector('[data-beads-detail] [aria-label="Children"]').scrollIntoView({ block: "end" })`);
	await until(shown(`[data-beads-detail] [data-beads-issue="${idOf(5_200)}"]`));
	await page.browser.back();
	await until(shown(row(idOf(0))));
	await choose("ready");
	for (let more = 0; more < 9; more++) {
		await until(`document.querySelector("[data-beads-more-listed]")`);
		await js(`document.querySelector("[data-beads-more-listed]").click()`);
	}
	await scroll("each.scrollHeight");
	await until(shown(row(idOf(500))));
	await bounded("in a long view");
	assert.deepEqual(page.browser.errors, []);
});

it("scrolls through history read a page at a time, in its view and under a shown issue", options, async () => {
	const closedAt = (at: number) => new Date(Date.parse(TIME) - at * 60_000).toISOString();
	const closed = JSON.parse(
		answerOf(
			issues(450, (at) => ({ parent: idOf(0), status: "closed", closed_at: closedAt(at) })),
			"",
		),
	).issues;
	const end = `[data-beads-detail] [data-beads-issue="${idOf(450)}"]`;
	await open("/all", answerOf([{ id: idOf(0), title: "The parent" }], "1"));
	await js(`window.doneIssues = ${JSON.stringify(closed)}`);
	await choose("closed");
	const COUNT = `document.querySelector("[data-beads-count]").dataset.beadsCount`;
	await until(`${COUNT} === "450"`, COUNT);
	await until(shown(row(idOf(1))));
	const MORE = `document.querySelector("[data-beads-more-listed]")`;
	for (let listed = 50; listed < 450; listed += 50) {
		await scroll("each.scrollHeight");
		await until(shown(row(idOf(listed))));
		await bounded(`with ${listed} listed`);
		const TOP = `document.querySelector('${row(idOf(listed))}').getBoundingClientRect().top`;
		const top = await js<number>(TOP);
		// The last page fails once: it is still offered, and asked for again.
		if (listed === 400) {
			await js("window.failing = true");
			await js(`${MORE}.click()`);
			await until(`/bd is busy/.test(document.querySelector("[data-beads-all]").innerText)`);
			await js("window.failing = false");
			await until(MORE, `${SCROLLER}.innerText.slice(-300)`);
		}
		await js(`${MORE}.click()`);
		await until(`document.querySelector('${row(idOf(listed))} ~ [data-beads-row]')`);
		const moved = Math.abs((await js<number>(TOP)) - top);
		assert.ok(moved <= 2, `more comes below what shows, which moved ${moved} pixels at ${listed}`);
	}
	await scroll("each.scrollHeight");
	await until(shown(row(idOf(450))));
	await bounded("at the end of history");
	assert.equal(await js(`${MORE} === null`), true);
	assert.equal(await js(`document.querySelector('${row(idOf(450))}').ariaSetSize`), "450");
	await page.browser.click(`${row(idOf(450))} [data-beads-issue]`);
	await until(`document.querySelector('[data-beads-detail="${idOf(450)}"]')`);
	await page.browser.back();
	await until(shown(row(idOf(450))));
	await until(`${FOCUSED} === "${idOf(450)}"`, FOCUSED);

	// Alone, an issue too much relates to says so, and reads its closed children the same way.
	await open("/all", answerOf([{ id: idOf(0), title: "The parent" }], "1"));
	await js(`window.doneIssues = ${JSON.stringify(closed)}`);
	await page.browser.click(`${row(idOf(0))} [data-beads-issue]`);
	const LOAD = `document.querySelector("[data-beads-detail] [data-beads-load-closed]")`;
	await until(`document.querySelector("[data-beads-detail] [data-beads-related-cut]")`);
	for (const left of [350, 250, 150, 50]) {
		await until(
			`document.querySelector("[data-beads-detail]").innerText.includes("${left} closed issues aren't loaded")`,
		);
		await js(`${LOAD}.click()`);
	}
	await until(`${LOAD} === null`);
	await js(`document.querySelector('[data-beads-detail] [aria-label="Children"]').scrollIntoView({ block: "end" })`);
	await until(shown(end));
	await bounded("under the shown issue");
	assert.deepEqual(page.browser.errors, []);
});
