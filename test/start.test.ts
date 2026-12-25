// Setting up and sharing in a real browser on a real server, as someone without a terminal does it. Runs with
// PI_ROAM_BROWSER_TESTS=1 and CHROMIUM_BIN, where bd is installed.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
	chmodSync,
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { BROWSER_SKIP, DESKTOP, ids, type OpenedPage, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { SettingsStore } from "../settings.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const skip = BROWSER_SKIP || (spawnSync("bd", ["version"]).status === 0 ? false : "bd is not installed");
const root = mkdtempSync(join(tmpdir(), "pi-beads-start-"));
/** Screenshots of each step go here, when asked for. */
const shots = process.env.BEADS_SHOTS;

/** The real bd, and one before it on the server's PATH that takes as long as a case wants, for all calls or one kind. */
const REAL_BD = skip ? "" : execFileSync("sh", ["-c", "command -v bd"], { encoding: "utf8" }).trim();
const slow = (seconds: string, only = "") => {
	writeFileSync(join(root, "seconds"), seconds);
	writeFileSync(join(root, "only"), only);
};
function slowBd(): void {
	mkdirSync(join(root, "bin"));
	const script = `#!/bin/sh
only=$(cat "${root}/only")
case " $* " in *" $only"*) sleep "$(cat "${root}/seconds")";; esac
exec "${REAL_BD}" "$@"
`;
	writeFileSync(join(root, "bin", "bd"), script);
	chmodSync(join(root, "bin", "bd"), 0o755);
	process.env.PATH = `${join(root, "bin")}:${process.env.PATH}`;
	slow("0");
}

let page: OpenedPage | undefined;
after(async () => {
	await page?.close(context);
	rmSync(root, { recursive: true, force: true });
});

it("sets up a project, shares it, and gets another's change", { skip, timeout: 600_000 }, async () => {
	const plugin = mkdtempSync(join(root, "plugin-"));
	for (const file of readdirSync(ROOT))
		if (/\.(tsx?|css)$|^(package|plugin)\.json$/.test(file)) copyFileSync(join(ROOT, file), join(plugin, file));
	const run = (cwd: string, command: string, ...args: string[]) =>
		execFileSync(command, args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
	const hub = join(root, "hub.git");
	const folder = join(root, "Paper Shop");
	run(root, "git", "init", "-q", "--bare", hub);
	run(root, "git", "clone", "-q", hub, folder);
	for (const [key, value] of [
		["user.name", "Ann"],
		["user.email", "ann@t.test"],
	] as const)
		run(folder, "git", "config", key, value);
	writeFileSync(join(folder, "README.md"), "# Paper Shop\n");
	run(folder, "git", "add", "-A");
	run(folder, "git", "commit", "-qm", "first");
	run(folder, "git", "push", "-q", "origin", "HEAD");

	slowBd();
	page = await openPage({ plugins: [plugin], as: owner, viewport: DESKTOP }, context);
	const { browser, server } = page;
	const by = { kind: "person", person: page.as.person } as const;
	const path = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const input = { folder: ids.folder(folder) };
		const home = await makeWorkspace(things, Project, { workspace: pi, name: "Shop", input, by }, ctx);
		const session = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace: home.workspace, name: "Errands", input: {}, by },
			ctx,
		);
		return `/w/${pi}/${home.workspace}/${session.workspace}/-/~side/ahanin.beads.issues?app=pi.coding.app`;
	}, context);
	const shot = async (name: string) => {
		if (shots !== undefined) await browser.screenshot(join(shots, `${name}.png`));
	};
	const allow = (changes: boolean) =>
		server.host.root(async (ctx) => (await ctx.get(SettingsStore, {})).set({ changes }, ctx), context);
	await allow(false);
	await page.open(path);
	await browser.settled("[data-beads-start]");
	assert.match(await browser.text("[data-beads-start]"), /Someone who may change issues/);
	assert.equal(await browser.evaluate("document.querySelector('[data-beads-set-up]') === null"), true);
	await allow(true);
	await page.open(path);

	await browser.settled('[data-beads-start="new"] [data-beads-set-up]');
	assert.match(await browser.text("[data-beads-start]"), /paper-shop-a3f/);
	await shot("start");
	await browser.click("[data-beads-set-up]");
	await browser.settled("[data-beads-sharing-open]");
	assert.match(run(folder, "git", "log", "-1", "--name-only", "--format="), /AGENTS\.md/);
	assert.equal(run(folder, "git", "status", "--short"), "");

	run(folder, "bd", "create", "Print the price list", "--silent");
	await browser.click("[data-beads-sharing-open]");
	await browser.settled("[data-beads-sync]");
	assert.match(
		await browser.text("[data-beads-sharing]"),
		/Nothing has been sent yet.*will be able to read every issue/s,
	);
	assert.equal(run(folder, "git", "ls-remote", hub).includes("refs/dolt"), false);
	await shot("first-send");
	await browser.click("[data-beads-sync]");
	const state = "[data-beads-sharing-state]";
	const says = (selector: string, words: RegExp) =>
		browser.wait(`${words}.test(document.querySelector(${JSON.stringify(selector)})?.textContent ?? "")`);
	await says(state, /Up to date/);

	// Two changes from a terminal: they wait to be sent, and the page says so without a press.
	const [first] = JSON.parse(run(folder, "bd", "list", "--json")) as { id: string }[];
	run(folder, "bd", "update", first!.id, "--title", "Mine");
	run(folder, "bd", "create", "Two", "--silent");
	await says(state, /2 changes to send/);

	// Somebody else changes the same later. The person syncs, leaves at once and comes back: nothing of it is lost.
	const other = join(root, "other");
	run(root, "git", "clone", "-q", hub, other);
	run(
		other,
		"bd",
		"init",
		"--non-interactive",
		"--stealth",
		"--skip-agents",
		"--skip-hooks",
		`--remote=git+file://${hub}`,
	);
	await new Promise((resolve) => setTimeout(resolve, 1_100));
	run(other, "bd", "update", first!.id, "--title", "Theirs");
	run(other, "bd", "create", "Order more paper", "--silent");
	run(other, "bd", "sync");
	slow("4", "sync");
	await browser.click("[data-beads-sync]");
	await browser.settled("[data-beads-running]");
	await browser.click("[data-beads-sharing] button");
	await says("[data-beads-waiting]", /Syncing/);
	await browser.click("[data-beads-sharing-open]");
	await browser.settled("[data-beads-running]");
	assert.equal(await browser.evaluate("document.querySelector('[data-beads-sync]') === null"), true, "one at a time");
	await shot("running");
	await browser.click("[data-beads-sharing] button");
	await says("[data-beads-waiting]", /replaced 1 of your changes/);
	await browser.click("[data-beads-waiting]");
	await browser.settled("[data-beads-replaced]");
	assert.match(await browser.text("[data-beads-last-sync]"), /yours was “Mine”, now “Theirs”.*New.*Order more paper/s);
	await says(state, /Up to date/);
	await shot("synced");
	await browser.click("[data-beads-put-away]");
	await browser.wait(`document.querySelector("[data-beads-last-sync]") === null`);

	// The remote goes away: the page says so, since when, and what waits, and never "Up to date".
	slow("0");
	renameSync(hub, `${hub}.away`);
	run(folder, "bd", "create", "Three", "--silent");
	await browser.click("[data-beads-sync]");
	await browser.settled("[data-beads-last-sync] [data-error-line]");
	await says(state, /wasn't found.*Last reached.*1 change to send/s);
	await shot("away");
	renameSync(`${hub}.away`, hub);

	// Each call to bd takes longer than the pause between two looks: a change still shows, and the pane says it is slow.
	await browser.click("[data-beads-sharing] button");
	slow("6");
	execFileSync(REAL_BD, ["create", "Slowly seen", "--silent"], { cwd: folder, stdio: "pipe" });
	await says("[data-beads-age]", /bd is busy/);
	await says("[data-beads-pane]", /Slowly seen/);
	slow("0");

	// Out of sight, the tab still says what needs the person.
	await browser.evaluate(`document.querySelector("[data-beads-pane]").parentElement.style.display = "none"`);
	run(folder, "bd", "create", "Which colour?", "--labels", "human", "--silent");
	await browser.wait(`[...document.querySelectorAll("span")].some((each) => each.textContent === "Beads · 1")`);
	assert.deepEqual(browser.errors, []);
	assert.deepEqual(server.errors, []);
});
