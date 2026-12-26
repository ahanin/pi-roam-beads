// Real Now pane, real bd. Measure from a successful external update until both the
// working row and section count agree, never requesting a refresh from the pane.
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { DESKTOP, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { type Fixture, seed } from "./fixtures.ts";
import { copyPlugin, projectPath } from "./pane.ts";

const reps = Number(process.env.REPS ?? 5);
const bd = execFileSync("which", ["bd"], { encoding: "utf8" }).trim();
const run = promisify(execFile);
async function measure(fixture: Fixture) {
	const report = (metric: string, value: number) => console.log(JSON.stringify({ fixture, metric, value }));
	const sandbox = mkdtempSync(join(tmpdir(), "pi-fresh-"));
	const original = process.env.PATH;
	try {
		const folder = mkdtempSync(join(sandbox, "store-"));
		const plugin = mkdtempSync(join(sandbox, "plugin-"));
		copyPlugin(plugin);
		seed(fixture, folder);
		const command = (...args: string[]) => run(bd, args, { cwd: folder, timeout: 30000 });
		await command("update", "perf-00001", "--status", "in_progress");
		// Only Pi's bd invocations go through the counting wrapper.
		const log = join(sandbox, "bd.log");
		symlinkSync(bd, join(sandbox, "bd.real"));
		writeFileSync(log, "");
		writeFileSync(join(sandbox, "bd"), `#!/bin/sh\nprintf x >> "$0.log"\nexec "$0.real" "$@"\n`, { mode: 0o700 });
		process.env.PATH = `${sandbox}:${original}`;
		const page = await openPage({ plugins: [plugin], as: owner, viewport: DESKTOP }, context);
		try {
			const { browser } = page;
			const path = await projectPath(page, folder, "");
			await page.open(path);
			await browser.settled('[data-beads-working="perf-00001"]');
			const visible = (working: boolean) =>
				browser.evaluate<boolean>(
					`(() => {
					const count = document.querySelector('[data-beads-in-progress] h3 span');
					const row = document.querySelector('[data-beads-working="perf-00002"]');
					return count?.checkVisibility() && count.innerText.startsWith('${working ? 2 : 1} in progress') &&
						(${working} ? row?.checkVisibility() : row === null);
				})()`,
				);
			if (!(await visible(false))) throw Error("Unexpected starting view");
			const count = () => statSync(log).size;
			const initial = count();
			if (!initial) throw Error("No pane bd invocations observed");
			await sleep(20000);
			report("idleCommands20s", count() - initial);
			const update = async (working: boolean) => {
				const start = performance.now();
				await command("update", "perf-00002", "--status", working ? "in_progress" : "open");
				const done = performance.now();
				while (!(await visible(working))) {
					if (performance.now() - done > 90000) throw Error("Stale status or count");
					await sleep(40);
				}
				return { write: done - start, fresh: performance.now() - done };
			};
			for (let i = 0; i < reps; i++) {
				// Race each write with an independent revision probe without gating visibility on its completion.
				const [, sample] = await Promise.all([command("vc", "status", "--json"), update(i % 2 === 0)]);
				report("contendedWriteMs", sample.write);
				report("freshMs", sample.fresh);
			}
		} finally {
			await page.close(context);
		}
	} finally {
		process.env.PATH = original;
		rmSync(sandbox, { recursive: true, force: true });
	}
}
for (const fixture of ["small", "active"] as const)
	if (!process.env.FIXTURE || process.env.FIXTURE === fixture) await measure(fixture);
