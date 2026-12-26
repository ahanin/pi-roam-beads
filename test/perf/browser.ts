// Controlled list RPC, real Chromium + Pi Roam pane. No database or project files under test.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { DESKTOP, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { parseList } from "../../parse.ts";
import { type Fixture, names, rows } from "./fixtures.ts";
import { copyPlugin, projectPath } from "./pane.ts";

// Replace the held client only in the disposable plugin. Each navigation gets a fresh, pending list reply.
function mockReplies(plugin: string) {
	copyPlugin(plugin);
	const pane = join(plugin, "beads-pane.tsx");
	const source = readFileSync(pane, "utf8");
	const seam = "beads={hold.held.plain}";
	if (!source.includes(seam)) throw Error("Update the pane RPC seam");
	const mock = `
const response = Promise.withResolvers();
const controlled = {
	list: () => { window.reply = response.resolve; return response.promise; },
	me: async () => undefined,
	askRemote: async () => {},
	views: async () => [],
};
`;
	writeFileSync(pane, `${source.replace(seam, "beads={controlled}")}${mock}`);
}

function payload(fixture: Fixture) {
	const data = rows(fixture);
	const blockers = new Map(
		data.map((row) => [row.id, row.dependencies.filter((d) => d.type === "blocks").map((d) => d.depends_on_id)]),
	);
	const list = parseList(JSON.stringify(data), {
		categories: new Map([["closed", "done"]]),
		ready: new Set(),
		blockers,
	});
	return JSON.stringify({ kind: "issues", version: fixture, ...list });
}

// Run inside Chromium. One animation frame after the DOM condition gives the browser a paint opportunity.
async function measure(answer: unknown) {
	const rpc = window as Window & { reply?: (answer: unknown) => void };
	const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
	const painted = async (test: () => boolean) => {
		const start = performance.now();
		do {
			await frame();
			if (performance.now() - start > 30000)
				throw Error(`Missing benchmark UI: ${document.body.innerText.slice(-500)}`);
		} while (!test());
		await frame();
	};
	await painted(() => typeof rpc.reply === "function");
	const count = () => document.querySelectorAll("[data-beads-row]").length;
	const start = performance.now();
	rpc.reply!(answer);
	await painted(() => {
		const button = document.querySelector<HTMLButtonElement>("[data-beads-row] [data-beads-issue]");
		if (!button || button.disabled) return false;
		const { x, y, width, height } = button.getBoundingClientRect();
		return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
	});
	const firstRowMs = performance.now() - start;
	const initial = count();
	const input = document.querySelector<HTMLInputElement>("[data-beads-search]")!;
	input.focus();
	await frame();
	// One common letter matches every title, opening even the deepest tree without a text-search RPC.
	const typed = performance.now();
	document.execCommand("insertText", false, "i");
	await painted(() => input.value === "i" && document.querySelector("[data-beads-narrowed]") !== null);
	const inputMs = performance.now() - typed;
	return { firstRowMs, inputMs, domRows: Math.max(initial, count()) };
}

const reps = Number(process.env.REPS ?? 5);
const fixtures = names.filter((name) => !process.env.FIXTURE || process.env.FIXTURE === name);
if (!Number.isSafeInteger(reps) || reps < 1 || !fixtures.length) throw Error("Invalid REPS or FIXTURE");
const plugin = mkdtempSync(join(tmpdir(), "perf-plugin-"));
const folder = mkdtempSync(join(tmpdir(), "perf-project-"));
try {
	mockReplies(plugin);
	const page = await openPage({ plugins: [plugin], as: owner, viewport: DESKTOP }, context);
	try {
		const path = await projectPath(page, folder, "/all");
		for (const fixture of fixtures) {
			const answer = payload(fixture);
			for (let i = 0; i < reps; i++) {
				await page.open(path);
				const result = await page.browser.evaluate<Record<string, number>>(`(${measure})(${answer})`);
				for (const [metric, value] of Object.entries(result))
					console.log(JSON.stringify({ fixture, metric, value }));
			}
		}
	} finally {
		await page.close(context);
	}
} finally {
	rmSync(plugin, { recursive: true, force: true });
	rmSync(folder, { recursive: true, force: true });
}
