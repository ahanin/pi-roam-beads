// The pane in a real browser on a real server, over a real `bd` database: what is in progress, the tree, and an issue
// alone. Runs with PI_ROAM_BROWSER_TESTS=1 and CHROMIUM_BIN, where bd is installed.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { BROWSER_SKIP, DESKTOP, ids, type OpenedPage, openPage, owner } from "@earendil-works/pi-roam/v1/testing";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
/** A screenshot of the Now page goes here, when asked for. */
const shots = process.env.BEADS_SHOTS;
const skip = BROWSER_SKIP || (spawnSync("bd", ["version"]).status === 0 ? false : "bd is not installed");

/** The files the plugin ships, apart from `node_modules`: Pi Roam's own plugins lie in it, and none may lie in another. */
let plugin: string;
let folder: string;
let page: OpenedPage | undefined;
before(() => {
	folder = mkdtempSync(join(tmpdir(), "pi-beads-pane-"));
	plugin = mkdtempSync(join(tmpdir(), "pi-beads-plugin-"));
	for (const file of readdirSync(ROOT))
		if (/\.(tsx?|css)$|^(package|plugin)\.json$/.test(file)) copyFileSync(join(ROOT, file), join(plugin, file));
});
after(async () => {
	await page?.close(context);
	rmSync(folder, { recursive: true, force: true });
	rmSync(plugin, { recursive: true, force: true });
});

it("shows what is in progress, the tree, and an issue alone", { skip, timeout: 600_000 }, async () => {
	const bd = (...args: string[]) => execFileSync("bd", args, { cwd: folder, encoding: "utf8", stdio: "pipe" }).trim();
	execFileSync("git", ["init", "-q"], { cwd: folder });
	bd("init", "--prefix", "t", "--non-interactive");
	const epic = bd("create", "An epic", "--type", "epic", "--silent");
	const child = bd("create", "A child", "--parent", epic, "--description", "Its *words*", "--silent");
	bd("close", bd("create", "A closed child", "--parent", epic, "--silent"));
	const other = bd("create", "Another epic", "--type", "epic", "--silent");
	const hidden = bd("create", "Under it", "--parent", other, "--silent");
	bd("update", child, "--status", "in_progress");
	const held = bd("create", "Ship it", "--silent");
	bd("gate", "create", "--type=human", "--blocks", held, "--title", "Release approval");
	// History the list doesn't read: an old closed child of the other epic.
	const OLD = "2020-01-01T00:00:00Z";
	const ancient = {
		id: "t-ancient",
		title: "Ancient work",
		description: "about the pelican",
		status: "closed",
		priority: 2,
		issue_type: "task",
		created_at: OLD,
		updated_at: OLD,
		closed_at: OLD,
		dependencies: [{ issue_id: "t-ancient", depends_on_id: other, type: "parent-child", created_at: OLD }],
	};
	execFileSync("bd", ["import", "-"], { cwd: folder, input: `${JSON.stringify(ancient)}\n`, stdio: "pipe" });

	page = await openPage({ plugins: [plugin], as: owner, viewport: DESKTOP }, context);
	const { browser, server } = page;
	const by = { kind: "person", person: page.as.person } as const;
	const path = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const home = await makeWorkspace(
			things,
			Project,
			{ workspace: pi, name: "Home", input: { folder: ids.folder(folder) }, by },
			ctx,
		);
		const session = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace: home.workspace, name: "Errands", input: {}, by },
			ctx,
		);
		return `/w/${pi}/${home.workspace}/${session.workspace}/-/~side/ahanin.beads.issues?app=pi.coding.app`;
	}, context);
	await page.open(path);

	const row = (id: string) => `[data-beads-row="${id}"]`;
	const has = (selector: string) =>
		browser.evaluate<boolean>(`document.querySelector(${JSON.stringify(selector)}) !== null`);
	await browser.settled(`[data-beads-working="${child}"]`);
	// Now: the gate needs a person, the epic worked on holds its work, the other one is among the other streams.
	assert.match(await browser.text("[data-beads-need]"), /Release approval.*Waits for a person.*1 issue waits/s);
	assert.ok(await has(`[data-beads-stream="${epic}"] [data-beads-working="${child}"]`));
	assert.match(
		await browser.text(`[data-beads-stream="${epic}"]`),
		/1\/2.*A child.*1 finished, 1 new since yesterday/s,
	);
	assert.ok(await has(`[data-beads-others] [data-beads-stream="${other}"]`));
	await browser.wait(
		`[...document.querySelectorAll("[role=tab], button, a, span")].some((e) => e.textContent === "Beads · 1")`,
	);
	if (shots !== undefined) await browser.screenshot(join(shots, "now.png"));

	await browser.click("[data-beads-all-open]");
	await browser.settled(row(epic));
	// The epic of what is in progress is open, the other one closed until its chevron is pressed.
	assert.ok(await has(row(child)));
	assert.equal(await has(row(hidden)), false);
	assert.ok(
		await has(`${row(epic)} [aria-label="Open, 50% done"][style*="50%"]`),
		"one of its two children is closed",
	);
	await browser.click(`${row(other)} [aria-expanded]`);
	await browser.settled(row(hidden));
	// Its closed child isn't read, and still counted.
	assert.match(await browser.text(row(other)), /1\/2/);
	assert.equal(await has(row("t-ancient")), false);

	// History on demand: the closed view lists it, a search finds it by its text, and it opens with its parent.
	const view = (name: string) =>
		browser.evaluate(
			`(() => { const select = document.querySelector("[data-beads-view]"); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, "${name}"); select.dispatchEvent(new Event("change", { bubbles: true })); })()`,
		);
	await view("closed");
	await browser.settled(row("t-ancient"));
	await view("all");
	await browser.type("[data-beads-search]", "pelican");
	await browser.wait(`document.querySelector("[data-beads-count]")?.dataset.beadsCount === "1"`);
	// Matches in texts follow changes of the issues (prb-7vr).
	bd("update", hidden, "--description", "a pelican too");
	await browser.wait(`document.querySelector("[data-beads-count]")?.dataset.beadsCount === "2"`);
	bd("update", hidden, "--description", "");
	await browser.wait(`document.querySelector("[data-beads-count]")?.dataset.beadsCount === "1"`);
	await browser.click(`${row("t-ancient")} [data-beads-issue]`);
	await browser.settled('[data-beads-detail="t-ancient"] [aria-label="Part of"]');
	assert.match(await browser.text('[data-beads-detail="t-ancient"]'), /Another epic/);
	await browser.back();
	// A closed row is faded, so never "settled": only that it is there again.
	await browser.wait(`document.querySelector('${row("t-ancient")}') !== null`);
	await browser.click("[data-beads-clear]");
	await view("open");
	await browser.wait(`document.querySelector('${row("t-ancient")}') === null`);

	await browser.click(`${row(child)} button`);
	await browser.settled(`[data-beads-detail="${child}"] em`);
	assert.match(await browser.text("[data-beads-detail] [data-beads-back]"), /All issues/);
	assert.ok((await browser.evaluate<string>("location.pathname")).endsWith(`/~side/ahanin.beads.issues/${child}`));
	await browser.back();
	await browser.settled(row(hidden));

	// A gate shows, and says what it waits for where it blocks.
	assert.match(await browser.text(row(held)), /Blocked/);
	await browser.click(`${row(held)} button`);
	await browser.settled(`[data-beads-detail="${held}"] [aria-label="Blocked by"]`);
	const blockers = await browser.text(`[data-beads-detail="${held}"] [aria-label="Blocked by"]`);
	assert.match(blockers, /Release approval.*Waits for a person/s);
	await browser.back();
	await browser.settled(row(hidden));

	// Acting: a comment, then a claim taken back, on the issue itself.
	await browser.click(`${row(hidden)} button`);
	const detail = `[data-beads-detail="${hidden}"]`;
	await browser.click(`${detail} [data-beads-act="comment"]`);
	await browser.type(`${detail} textarea`, "From the pane");
	await browser.click(`${detail} [data-beads-send]`);
	await browser.settled(`${detail} [data-beads-comments]`);
	assert.match(await browser.text(`${detail} [data-beads-comments]`), /From the pane/);
	await browser.click(`${detail} [data-beads-act="claim"]`);
	await browser.settled(`${detail} [data-beads-act="release"], ${detail} [data-beads-act="close"]`);
	const stands = (id: string) => (JSON.parse(bd("show", id, "--json")) as { status: string; assignee?: string }[])[0]!;
	assert.equal(stands(hidden).assignee, page.as.name);
	await browser.click("[data-beads-undo]");
	await browser.settled(`${detail} [data-beads-act="claim"]`);
	assert.deepEqual([stands(hidden).status, stands(hidden).assignee], ["open", undefined]);
	if (shots !== undefined) {
		await browser.click(`${detail} [data-beads-more]`);
		await browser.settled(`${detail} [data-beads-more-acts]`);
		await browser.screenshot(join(shots, "acts.png"));
	}

	// An agent's issue closes only after a word about it.
	bd("--actor=agent-1", "update", hidden, "--claim");
	await browser.wait(`/agent-1/.test(document.querySelector('${detail}')?.textContent ?? "")`);
	await browser.click(`${detail} [data-beads-act="close"]`);
	await browser.settled(`${detail} [data-beads-over]`);
	assert.equal(stands(hidden).status, "in_progress");
	await browser.click(`${detail} [data-beads-over]`);
	await browser.settled(`${detail} [data-beads-act="reopen"]`);
	await browser.click("[data-beads-undo]");
	await browser.settled(`${detail} [data-beads-act="comment"]`);
	assert.deepEqual([stands(hidden).status, stands(hidden).assignee], ["in_progress", "agent-1"]);
	bd("--actor=agent-1", "unclaim", hidden);

	// The approval, from the Now page.
	await browser.click(`${detail} [data-beads-back]`);
	await browser.settled(row(epic));
	await browser.click("[data-beads-back]");
	await browser.settled('[data-beads-need] ~ * [data-beads-act="approve"]');
	if (shots !== undefined) await browser.screenshot(join(shots, "need.png"));
	await browser.click('[data-beads-need] ~ * [data-beads-act="approve"]');
	await browser.wait(`document.querySelector("[data-beads-need]") === null`);
	assert.equal(bd("blocked", "--json").includes(held), false);

	// Adding: a title and Enter, twice in a row, the second taken back.
	const listed = () => bd("list", "--json");
	await browser.click("[data-beads-new]");
	await browser.type("[data-beads-add-form] input", "Buy stamps");
	await browser.enter();
	await browser.wait(`/Added: Buy stamps/.test(document.querySelector("[data-beads-last]")?.textContent ?? "")`);
	await browser.type("[data-beads-add-form] input", "Buy glue");
	await browser.enter();
	await browser.wait(`/Added: Buy glue/.test(document.querySelector("[data-beads-last]")?.textContent ?? "")`);
	await browser.click("[data-beads-undo]");
	await browser.wait(`/Taken back/.test(document.querySelector("[data-beads-last]")?.textContent ?? "")`);
	assert.equal(await has("[data-beads-open-last]"), false, "it is gone, so it can't be opened");
	assert.deepEqual([listed().includes("Buy stamps"), listed().includes("Buy glue")], [true, false]);

	await browser.click("[data-beads-new]");
	await browser.wait(`document.querySelector("[data-beads-add-form]") === null`);

	// Editing a text while an agent writes the same: both are kept until the person decides.
	await browser.click(`[data-beads-stream="${epic}"] [data-epic]`);
	const page2 = `[data-beads-detail="${epic}"]`;
	await browser.click(`${page2} [data-beads-add-field="description"]`);
	await browser.type(`${page2} [data-beads-editing="description"]`, "Mine");
	bd("--actor=agent-1", "update", epic, "--description", "The agent's");
	await browser.settled(`${page2} [data-beads-overtaken]`);
	assert.match(await browser.text(`${page2} [data-beads-overtaken]`), /The agent's/);
	if (shots !== undefined) await browser.screenshot(join(shots, "overtaken.png"));
	await browser.click(`${page2} [data-beads-mine]`);
	await browser.click(`${page2} [data-beads-save]`);
	await browser.wait(`/Description changed/.test(document.querySelector("[data-beads-last]")?.textContent ?? "")`);
	assert.match(bd("show", epic), /Mine/);
	await browser.click("[data-beads-undo]");
	await browser.wait(`/Taken back/.test(document.querySelector("[data-beads-last]")?.textContent ?? "")`);
	assert.match(bd("show", epic), /The agent's/);

	// A relation by search.
	await browser.click(`${page2} [data-beads-relate]`);
	await browser.type(`${page2} [data-beads-relating] input`, "stamps");
	await browser.click(`${page2} [data-beads-found] button`);
	await browser.settled(`${page2} [data-beads-unrelate]`);
	if (shots !== undefined) await browser.screenshot(join(shots, "edit.png"));
	assert.match(bd("blocked", "--json"), new RegExp(epic));
	await browser.click("[data-beads-undo]");
	await browser.wait(`document.querySelector('${page2} [data-beads-unrelate]') === null`);
	await browser.click(`${page2} [data-beads-back]`);

	// Finding, by keys: the search, a match inside a text, a field, and a view kept for later.
	const press = (key: string) =>
		browser.evaluate(
			`(document.activeElement?.closest("[data-beads-pane]") === null ? document.querySelector("[data-beads-pane]") : document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true }))`,
		);
	await browser.settled("[data-beads-others]");
	await press("/");
	await browser.wait(`document.activeElement?.matches("[data-beads-search]") === true`);
	await browser.type("[data-beads-search]", "agent's");
	await browser.wait(`document.querySelector("[data-beads-count]")?.dataset.beadsCount === "1"`);
	assert.ok(await has(row(epic)), "found by its description");
	await browser.click("[data-beads-keep-view]");
	await browser.type("[data-beads-view-name]", "Herons");
	await browser.enter();
	await browser.settled("[data-beads-drop-view]");
	if (shots !== undefined) await browser.screenshot(join(shots, "find.png"));
	await browser.click("[data-beads-clear]");
	await browser.wait(`Number(document.querySelector("[data-beads-count]")?.dataset.beadsCount) > 1`);
	assert.match(await browser.text("[data-beads-view]"), /Herons/);
	await browser.evaluate(`document.querySelector("[data-beads-pane]").focus()`);
	await press("j");
	await browser.wait(`document.activeElement?.matches("[data-beads-issue]") === true`);
	await press("Escape");
	await browser.settled("[data-beads-others]");

	// A key typed into the chat is the chat's.
	const composer = '[contenteditable="true"]';
	await browser.click(composer);
	await browser.type(composer, "n/ Look at @stamps");
	await browser.wait(
		`[...document.querySelectorAll('[role="option"]')].some((e) => /Buy stamps/.test(e.textContent))`,
	);
	assert.equal(await has("[data-beads-add-form]"), false);
	if (shots !== undefined) await browser.screenshot(join(shots, "mention.png"));
	await browser.enter();
	await browser.wait(`/Buy stamps/.test(document.querySelector('${composer}')?.textContent ?? "")`);

	// A change from elsewhere shows by itself.
	bd("update", hidden, "--status", "in_progress");
	await browser.wait(`document.querySelector('[data-beads-working="${hidden}"]') !== null`);
	// Start saves first. Undo releases the claim without losing the new issue or the edited field.
	await browser.click("[data-beads-new]");
	const start = "[data-beads-start-work]";
	await browser.type("[data-beads-add-form] input", "Pack parcels");
	await browser.click(start);
	const started = () =>
		browser.wait(`/Started: Pack parcels/.test(document.querySelector("[data-beads-last]")?.textContent ?? "")`);
	await started();
	const made = (await browser.evaluate(`document.querySelector("[data-beads-last]").dataset.beadsLast`)) as string;
	assert.deepEqual([stands(made).status, stands(made).assignee], ["in_progress", page.as.name]);
	await browser.click("[data-beads-undo]");
	await browser.wait(`/Taken back/.test(document.querySelector("[data-beads-last]")?.textContent ?? "")`);
	await browser.click("[data-beads-open-last]");
	const parcel = `[data-beads-detail="${made}"]`;
	await browser.click(`${parcel} [data-beads-add-field="description"]`);
	await browser.type(`${parcel} [data-beads-editing="description"]`, "Wrap in paper");
	await browser.click(`${parcel} ${start}`);
	await started();
	assert.match(bd("show", made), /Wrap in paper/);
	assert.equal(stands(made).assignee, page.as.name);
	await browser.click("[data-beads-undo]");
	await browser.wait(`/Taken back/.test(document.querySelector("[data-beads-last]")?.textContent ?? "")`);
	assert.equal(stands(made).status, "open");
	assert.match(bd("show", made), /Wrap in paper/);
	assert.deepEqual(browser.errors, []);
	assert.deepEqual(server.errors, []);
});

it("shows a large active set whole, without being asked", { skip, timeout: 600_000 }, async () => {
	const large = mkdtempSync(join(tmpdir(), "pi-beads-large-"));
	try {
		const bd = (args: string[], input?: string) =>
			execFileSync("bd", args, { cwd: large, encoding: "utf8", stdio: "pipe", input });
		execFileSync("git", ["init", "-q"], { cwd: large });
		bd(["init", "--prefix", "t", "--non-interactive"]);
		const rows = Array.from({ length: 180 }, (_, at) => {
			const created_at = new Date(Date.UTC(2024, 0, 1, 0, 0, at)).toISOString();
			return { id: `t-${String(at).padStart(3, "0")}`, title: `Issue ${at}`, status: "open", created_at };
		});
		bd(["import", "-"], `${rows.map((each) => JSON.stringify(each)).join("\n")}\n`);
		const { browser, server } = page!;
		const by = { kind: "person", person: page!.as.person } as const;
		const path = await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);
			const home = await makeWorkspace(
				things,
				Project,
				{ workspace: pi, name: "Large", input: { folder: ids.folder(large) }, by },
				ctx,
			);
			const session = await makeWorkspace(
				things,
				SessionWorkspace,
				{ workspace: home.workspace, name: "Much", input: {}, by },
				ctx,
			);
			return `/w/${pi}/${home.workspace}/${session.workspace}/-/~side/ahanin.beads.issues/all?app=pi.coding.app`;
		}, context);
		await page!.open(path);
		const count = `document.querySelector("[data-beads-count]")?.dataset.beadsCount`;
		const oldest = `document.querySelector('[data-beads-row="t-000"]') !== null`;
		await browser.wait(`${count} === "180"`);
		assert.equal(await browser.evaluate(oldest), true);
		assert.doesNotMatch(await browser.text("[data-beads-all]"), /at least/);
		assert.deepEqual(browser.errors, []);
	} finally {
		rmSync(large, { recursive: true, force: true });
	}
});
