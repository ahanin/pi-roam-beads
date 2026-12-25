// Setting up and sharing in a real browser on a real server, as someone without a terminal does it. Runs with
// PI_ROAM_BROWSER_TESTS=1 and CHROMIUM_BIN, where bd is installed.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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

let page: OpenedPage | undefined;
after(async () => {
	await page?.close(context);
	rmSync(root, { recursive: true, force: true });
});

it("sets up a project, shares it, and gets another's change", { skip, timeout: 400_000 }, async () => {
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
		return `/w/${pi}/${home.workspace}/${session.workspace}/-/~side/roamer.beads.issues?app=pi.coding.app`;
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
	await browser.wait(`/Up to date/.test(document.querySelector("[data-beads-sharing-state]")?.textContent ?? "")`);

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
	run(other, "bd", "create", "Order more paper", "--silent");
	run(other, "bd", "sync");
	await browser.click("[data-beads-sync]");
	await browser.settled("[data-beads-came]");
	assert.match(await browser.text("[data-beads-came]"), /New.*Order more paper/s);
	await shot("synced");
	assert.deepEqual(browser.errors, []);
	assert.deepEqual(server.errors, []);
});
