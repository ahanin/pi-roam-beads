// An issue in the chat, end to end in a real browser and a real session: mentioned with `@` and copied from the pane, sent,
// and read by the agent's model. Runs with PI_ROAM_BROWSER_TESTS=1 and CHROMIUM_BIN, where bd is installed.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	sessionOf,
	ThingsList,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	DESKTOP,
	ids,
	type OpenedPage,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	within,
} from "@earendil-works/pi-roam/v1/testing";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const skip = BROWSER_SKIP || (spawnSync("bd", ["version"]).status === 0 ? false : "bd is not installed");
const root = mkdtempSync(join(tmpdir(), "pi-beads-mention-"));

let page: OpenedPage | undefined;
after(async () => {
	await page?.close(context);
	rmSync(root, { recursive: true, force: true });
});

it("hands a mentioned and a pasted issue to the agent", { skip, timeout: 400_000 }, async () => {
	const plugin = mkdtempSync(join(root, "plugin-"));
	for (const file of readdirSync(ROOT))
		if (/\.(tsx?|css)$|^(package|plugin)\.json$/.test(file)) copyFileSync(join(ROOT, file), join(plugin, file));
	const folder = mkdtempSync(join(root, "project-"));
	const bd = (...args: string[]) => execFileSync("bd", args, { cwd: folder, encoding: "utf8", stdio: "pipe" }).trim();
	execFileSync("git", ["init", "-q"], { cwd: folder });
	bd("init", "--prefix", "t", "--non-interactive", "--stealth", "--skip-agents", "--skip-hooks");
	const stamps = bd("create", "Buy stamps", "--description", "The ones with herons", "--silent");
	const glue = bd("create", "Buy glue", "--description", "Without solvents", "--silent");

	page = await openPage({ plugins: [plugin, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context);
	const { browser, server } = page;
	const person = page.as;
	const by = { kind: "person", person: person.person } as const;
	const made = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const input = { folder: ids.folder(folder) };
		const home = await makeWorkspace(things, Project, { workspace: pi, name: "Home", input, by }, ctx);
		return { pi, home: home.workspace };
	}, context);
	const provider = await testModelProvider(server, { workspace: made.home, by: person, script: ["Done."] }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	const session = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const place = { workspace: made.home, name: "Errands", input: { model }, by };
		return sessionOf((await makeWorkspace(things, SessionWorkspace, place, ctx)).workspace);
	}, context);
	await page.open(`/w/${made.pi}/${made.home}/${session}/-/~side/ahanin.beads.issues/${glue}?app=pi.coding.app`);

	const composer = '[contenteditable="true"]';
	const detail = `[data-beads-detail="${glue}"]`;
	await browser.click(`${detail} [data-beads-more]`);
	await browser.click(`${detail} [data-beads-copy]`);
	await browser.wait(`/Copied/.test(document.querySelector('${detail} [data-beads-copy]')?.textContent ?? "")`);
	await browser.click(composer);
	await browser.call("Input.dispatchKeyEvent", { type: "keyDown", key: "v", code: "KeyV", commands: ["paste"] });
	await browser.wait(`/Buy glue/.test(document.querySelector('${composer}')?.textContent ?? "")`);
	await browser.type(composer, " and @stamps");
	await browser.wait(
		`[...document.querySelectorAll('[role="option"]')].some((e) => /Buy stamps/.test(e.textContent))`,
	);
	await browser.enter();
	await browser.wait(`/Buy stamps/.test(document.querySelector('${composer}')?.textContent ?? "")`);
	await browser.enter();

	const said = await (await server.client(person, context)).root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const { rows } = await until(things.list, (list) => list.rows.length > 0, within("the agent", ctx));
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, rows[0]!)! });
		const main = (await until(agent.main, (key) => key !== null, within("the conversation", ctx)))!;
		const read = withTicks(await ctx.get(AgentConversation, { session, conversation: main }), "read")!;
		const view = await until(
			read.view,
			(now) => JSON.stringify(now ?? "").includes("Done."),
			within("the answer", ctx),
		);
		return JSON.stringify(view);
	}, context);
	// The page's view leaves out what the model read, and says how long it was.
	for (const [id, text] of [
		[glue, "Without solvents"],
		[stamps, "The ones with herons"],
	] as const) {
		assert.match(said, new RegExp(`"id":"${id}"\\},"label":"[^"]*","at":\\d+,"end":\\d+,"outcome":"expanded"`));
		assert.ok(said.includes(`"chars":${`## Description\n\n${text}`.length}}`), `the model read what ${id} says`);
	}
	assert.deepEqual(browser.errors, []);
	assert.deepEqual(server.errors, []);
});
